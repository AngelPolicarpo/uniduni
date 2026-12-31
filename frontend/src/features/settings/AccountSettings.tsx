import { useState } from "react";
import { Bell, HardDrive, Headphones, Info, Palette, User, Wifi } from "lucide-react";
import { AccountStorageTab } from "./AccountStorageTab";
import { SettingsLayout } from "./SettingsLayout";
import { AccountAppearanceTab } from "./AccountAppearanceTab";
import { AccountAboutTab } from "./AccountAboutTab";
import { AccountDevicesTab } from "./AccountDevicesTab";
import { AccountIdentityTab } from "./AccountIdentityTab";
import { AccountNetworkTab } from "./AccountNetworkTab";
import { AccountNotificationsTab } from "./AccountNotificationsTab";
import { useIdentityStore } from "../../store/identityStore";
import { useUiStore } from "../../store/uiStore";

const TABS = [
  { id: "account", label: "Minha conta", icon: <User size={16} strokeWidth={2} /> },
  { id: "devices", label: "Dispositivos", icon: <Headphones size={16} strokeWidth={2} /> },
  { id: "appearance", label: "Aparência", icon: <Palette size={16} strokeWidth={2} /> },
  { id: "notifications", label: "Notificações", icon: <Bell size={16} strokeWidth={2} /> },
  { id: "storage", label: "Armazenamento", icon: <HardDrive size={16} /> },
  { id: "network", label: "Rede", icon: <Wifi size={16} strokeWidth={2} /> },
  { id: "about", label: "Sobre e atualizações", icon: <Info size={16} strokeWidth={2} /> },
];

export interface AccountSettingsProps {
  onClose: () => void;
}

/**
 * 3.1 Configurações de conta — identidade local, dispositivos, aparência,
 * notificações e diagnóstico de rede, independente de comunidade ativa.
 *
 * Cada aba é um componente próprio: esta tela decide qual delas está na
 * frente, e nada mais.
 */
export function AccountSettings({ onClose }: AccountSettingsProps) {
  // A aba pedida por quem abriu (`openAccountSettings(aba)`); depois, a pessoa navega.
  const [destino] = useState(() => useUiStore.getState().abaDaConta);
  const numaSecao = destino === "contas" || destino === "privacidade";
  const [tab, setTab] = useState<string>(numaSecao ? "account" : destino);
  // Vale para a abertura: voltar a Minha conta depois começa pelo topo.
  const [irPara, setIrPara] = useState(numaSecao ? destino : null);
  const identity = useIdentityStore((state) => state.identity);

  if (!identity) return null;

  return (
    <SettingsLayout
      title="Configurações"
      items={TABS}
      activeId={tab}
      onSelect={(id) => {
        setIrPara(null);
        setTab(id);
      }}
      onClose={onClose}
    >
      {tab === "account" && <AccountIdentityTab identity={identity} irPara={irPara} />}
      {tab === "devices" && <AccountDevicesTab />}

      {tab === "appearance" && <AccountAppearanceTab />}
      {tab === "notifications" && <AccountNotificationsTab />}
      {tab === "storage" && <AccountStorageTab />}
      {tab === "network" && <AccountNetworkTab />}
      {tab === "about" && <AccountAboutTab />}
    </SettingsLayout>
  );
}
