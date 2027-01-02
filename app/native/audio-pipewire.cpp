// Som dos aplicativos na saída padrão. Cada link parte de uma porta de
// reprodução. Não conectamos a um monitor, microfone ou dispositivo virtual.
// O processo termina com o pai e os links pertencem apenas a esta conexão.
#include <pipewire/pipewire.h>
#include <pipewire/extensions/metadata.h>
#include <spa/param/audio/format-utils.h>
#include <spa/utils/json.h>

#include <cstdlib>
#include <cstdio>
#include <cstring>
#include <map>
#include <set>
#include <string>
#include <unistd.h>
#include <sys/prctl.h>

namespace {
using Id = uint32_t;
using Par = std::pair<Id, Id>;
struct Cliente {
    pw_client *obj;
    spa_hook hook{};
    bool permitido = false;
};
struct No { Id cliente; std::string classe, nome; };
struct Porta { Id no; std::string canal; bool entrada; };

pw_main_loop *loop;
pw_core *core;
pw_registry *registro;
pw_stream *fluxo;
pw_metadata *metadados;
spa_hook ouveMetadados{};
Id idMetadados = PW_ID_ANY;
std::string saida;
std::map<Id, Cliente> clientes;
std::map<Id, No> nos;
std::map<Id, Porta> portas;
std::map<Id, Par> rotas;
std::map<Par, pw_proxy *> links;
bool pronto = false;

const char *valor(const spa_dict *props, const char *chave) {
    auto v = props ? spa_dict_lookup(props, chave) : nullptr;
    return v ? v : "";
}
Id numero(const spa_dict *props, const char *chave) {
    auto v = valor(props, chave);
    return *v ? strtoul(v, nullptr, 10) : PW_ID_ANY;
}

// O serviço de áudio do Chromium é um processo filho. O PID do servidor
// pipewire-pulse (pipewire.sec.pid) é igual para vários aplicativos.
bool externo(const spa_dict *props) {
    if (strcasestr(valor(props, PW_KEY_APP_ID), "uniduni") ||
        strcasestr(valor(props, PW_KEY_APP_PROCESS_BINARY), "uniduni") ||
        strcasestr(valor(props, PW_KEY_APP_NAME), "uniduni")) return false;
    auto pid = numero(props, PW_KEY_APP_PROCESS_ID);
    for (int i = 0; i < 64 && pid > 1 && pid != PW_ID_ANY; ++i) {
        if (pid == (Id)getppid() || pid == (Id)getpid()) return false;
        auto arq = fopen(("/proc/" + std::to_string(pid) + "/stat").c_str(), "r");
        if (!arq) return false;
        char linha[1024];
        auto fim = fgets(linha, sizeof(linha), arq) ? strrchr(linha, ')') : nullptr;
        fclose(arq);
        if (!fim || sscanf(fim, ") %*c %u", &pid) != 1) return false;
    }
    return pid == 1;
}

void atualizar() {
    if (!pronto) return;
    auto eu = pw_stream_get_node_id(fluxo);
    std::set<Par> alvos;
    for (auto &[id, rota] : rotas) {
        auto de = portas.find(rota.first), para = portas.find(rota.second);
        if (de == portas.end() || para == portas.end() || para->second.no == eu) continue;
        auto fonte = nos.find(de->second.no), destino = nos.find(para->second.no);
        if (saida.empty() || fonte == nos.end() || destino == nos.end() ||
            fonte->second.classe != "Stream/Output/Audio" ||
            destino->second.classe != "Audio/Sink" || destino->second.nome != saida) continue;
        auto cliente = clientes.find(fonte->second.cliente);
        if (cliente == clientes.end() || !cliente->second.permitido) continue;
        for (auto &[entrada, p] : portas) {
            if (p.no == eu && p.entrada && (p.canal == para->second.canal || para->second.canal == "MONO"))
                alvos.emplace(rota.first, entrada);
        }
    }
    for (auto i = links.begin(); i != links.end();) {
        if (alvos.count(i->first)) { ++i; continue; }
        pw_proxy_destroy(i->second);
        i = links.erase(i);
    }
    for (auto par : alvos) {
        if (links.count(par)) continue;
        auto props = pw_properties_new(
            PW_KEY_LINK_OUTPUT_NODE, std::to_string(portas.at(par.first).no).c_str(),
            PW_KEY_LINK_OUTPUT_PORT, std::to_string(par.first).c_str(),
            PW_KEY_LINK_INPUT_NODE, std::to_string(eu).c_str(),
            PW_KEY_LINK_INPUT_PORT, std::to_string(par.second).c_str(),
            PW_KEY_LINK_PASSIVE, "true", nullptr);
        auto link = static_cast<pw_proxy *>(pw_core_create_object(core, "link-factory",
            PW_TYPE_INTERFACE_Link, PW_VERSION_LINK, &props->dict, 0));
        pw_properties_free(props);
        if (link) links.emplace(par, link);
    }
}

int padrao(void *, Id sujeito, const char *chave, const char *, const char *valor) {
    if (sujeito || (chave && strcmp(chave, "default.audio.sink"))) return 0;
    saida.clear();
    if (valor) {
        spa_json json, obj;
        spa_json_init(&json, valor, strlen(valor));
        char k[128], v[1024];
        if (spa_json_enter_object(&json, &obj) > 0)
            while (spa_json_get_string(&obj, k, sizeof(k)) > 0 &&
                   spa_json_get_string(&obj, v, sizeof(v)) > 0)
                if (!strcmp(k, "name")) saida = v;
    }
    atualizar();
    return 0;
}

void dadosCliente(void *data, const pw_client_info *info) {
    if (!(info->change_mask & PW_CLIENT_CHANGE_MASK_PROPS)) return;
    static_cast<Cliente *>(data)->permitido = externo(info->props);
    atualizar();
}

void adicionar(void *, Id id, uint32_t, const char *tipo, uint32_t, const spa_dict *p) {
    if (!p) return;
    if (!strcmp(tipo, PW_TYPE_INTERFACE_Node)) {
        nos[id] = {numero(p, PW_KEY_CLIENT_ID), valor(p, PW_KEY_MEDIA_CLASS), valor(p, PW_KEY_NODE_NAME)};
    } else if (!strcmp(tipo, PW_TYPE_INTERFACE_Port)) {
        portas[id] = {numero(p, PW_KEY_NODE_ID), valor(p, PW_KEY_AUDIO_CHANNEL),
                      !strcmp(valor(p, PW_KEY_PORT_DIRECTION), "in")};
    } else if (!strcmp(tipo, PW_TYPE_INTERFACE_Link)) {
        rotas[id] = {numero(p, PW_KEY_LINK_OUTPUT_PORT), numero(p, PW_KEY_LINK_INPUT_PORT)};
    } else if (!strcmp(tipo, PW_TYPE_INTERFACE_Client)) {
        auto &c = clientes[id];
        c.obj = static_cast<pw_client *>(pw_registry_bind(registro, id, tipo, PW_VERSION_CLIENT, 0));
        static const pw_client_events ev{.version = PW_VERSION_CLIENT_EVENTS, .info = dadosCliente};
        if (c.obj) pw_client_add_listener(c.obj, &c.hook, &ev, &c);
    } else if (!strcmp(tipo, PW_TYPE_INTERFACE_Metadata) && !strcmp(valor(p, PW_KEY_METADATA_NAME), "default")) {
        idMetadados = id;
        metadados = static_cast<pw_metadata *>(pw_registry_bind(registro, id, tipo, PW_VERSION_METADATA, 0));
        static const pw_metadata_events ev{.version = PW_VERSION_METADATA_EVENTS, .property = padrao};
        if (metadados) pw_metadata_add_listener(metadados, &ouveMetadados, &ev, nullptr);
    } else return;
    atualizar();
}

void remover(void *, Id id) {
    if (auto c = clientes.find(id); c != clientes.end()) {
        if (c->second.obj) pw_proxy_destroy(reinterpret_cast<pw_proxy *>(c->second.obj));
        clientes.erase(c);
    }
    if (id == idMetadados) {
        if (metadados) pw_proxy_destroy(reinterpret_cast<pw_proxy *>(metadados));
        idMetadados = PW_ID_ANY;
        saida.clear();
    }
    nos.erase(id);
    portas.erase(id);
    rotas.erase(id);
    atualizar();
}

void enviar(const void *data, size_t n) {
    auto p = static_cast<const char *>(data);
    while (n) {
        ssize_t escritos = write(STDOUT_FILENO, p, n);
        if (escritos < 0 && errno == EINTR) continue;
        if (escritos <= 0) { pw_main_loop_quit(loop); return; }
        p += escritos;
        n -= escritos;
    }
}

void capturar(void *) {
    while (pw_buffer *b = pw_stream_dequeue_buffer(fluxo)) {
        const auto &d = b->buffer->datas[0];
        if (d.data && d.chunk->offset <= d.maxsize && d.chunk->size <= d.maxsize - d.chunk->offset)
            enviar(static_cast<const char *>(d.data) + d.chunk->offset, d.chunk->size);
        pw_stream_queue_buffer(fluxo, b);
    }
}

void estado(void *, pw_stream_state, pw_stream_state s, const char *) {
    if (s == PW_STREAM_STATE_ERROR || s == PW_STREAM_STATE_UNCONNECTED) pw_main_loop_quit(loop);
    if (!pronto && s == PW_STREAM_STATE_PAUSED) {
        pronto = true;
        enviar("PW48", 4);
        atualizar();
    }
}

void erro(void *, Id id, int, int res, const char *) {
    // Ao fechar um aplicativo, o servidor já pode ter descartado seus links.
    // Só encerrar a captura se perdermos a conexão com o servidor.
    if (id == PW_ID_CORE && res == -EPIPE) pw_main_loop_quit(loop);
}
} // namespace

int main(int argc, char **argv) {
    if (prctl(PR_SET_PDEATHSIG, SIGTERM) != 0 || getppid() == 1) return 1;
    setenv("PIPEWIRE_AUTOCONNECT", "false", 1);
    pw_init(&argc, &argv);
    loop = pw_main_loop_new(nullptr);
    if (!loop) return 1;
    auto ctx = pw_context_new(pw_main_loop_get_loop(loop), nullptr, 0);
    if (!ctx) return 1;
    core = pw_context_connect(ctx, nullptr, 0);
    if (!core) return 1;
    spa_hook escutaCore{}, escutaRegistro{}, escutaFluxo{};
    const pw_core_events evCore{.version = PW_VERSION_CORE_EVENTS, .error = erro};
    pw_core_add_listener(core, &escutaCore, &evCore, nullptr);
    registro = pw_core_get_registry(core, PW_VERSION_REGISTRY, 0);
    if (!registro) return 1;
    const pw_registry_events evRegistro{.version = PW_VERSION_REGISTRY_EVENTS, .global = adicionar, .global_remove = remover};
    pw_registry_add_listener(registro, &escutaRegistro, &evRegistro, nullptr);
    fluxo = pw_stream_new(core, "Uniduni", pw_properties_new(
        PW_KEY_MEDIA_TYPE, "Audio", PW_KEY_MEDIA_CATEGORY, "Capture",
        PW_KEY_NODE_NAME, "uniduni.captura", PW_KEY_NODE_AUTOCONNECT, "false",
        PW_KEY_NODE_LATENCY, "480/48000", nullptr));
    if (!fluxo) return 1;
    const pw_stream_events evFluxo{.version = PW_VERSION_STREAM_EVENTS, .state_changed = estado, .process = capturar};
    pw_stream_add_listener(fluxo, &escutaFluxo, &evFluxo, nullptr);
    uint8_t buffer[1024];
    spa_pod_builder builder = SPA_POD_BUILDER_INIT(buffer, sizeof(buffer));
    spa_audio_info_raw audio{.format = SPA_AUDIO_FORMAT_S16_LE, .rate = 48000, .channels = 2,
        .position = {SPA_AUDIO_CHANNEL_FL, SPA_AUDIO_CHANNEL_FR}};
    const spa_pod *formato = spa_format_audio_raw_build(&builder, SPA_PARAM_EnumFormat, &audio);
    if (pw_stream_connect(fluxo, PW_DIRECTION_INPUT, PW_ID_ANY, PW_STREAM_FLAG_MAP_BUFFERS, &formato, 1) < 0)
        return 1;
    pw_main_loop_run(loop);
    return pronto ? 0 : 1;
}
