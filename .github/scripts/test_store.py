"""Simula as chamadas do Partner Center sem rede, credenciais ou publicação."""
import runpy
import unittest
from pathlib import Path
from unittest.mock import Mock

store = runpy.run_path(str(Path(__file__).with_name("certificar-store.py")))


class Certificacao(unittest.TestCase):
    def setUp(self):
        self.produto = {"packageFamilyName": store["FAMILIA"], "lastPublishedApplicationSubmission": {"id": "1"}}
        antigo = {"id": "appx1", "architecture": "X64", "version": "1.5.0.0"}
        self.rascunho = {"id": "2", "fileUploadUrl": "https://teste.blob.core.windows.net/envio",
                         "applicationPackages": [antigo.copy()], "targetPublishMode": "Immediate"}
        self.releitura = {"targetPublishMode": "Manual"}
        self.api = Mock(side_effect=[self.produto, {"applicationPackages": [antigo]},
                                     self.rascunho, {}, self.releitura, {}])
        self.upload = Mock()

    def enviar(self, versao="1.6.0.0"):
        store["certificar"](self.api, self.upload, Path("novo.appx"), versao)

    def test_envia_so_para_certificacao(self):
        self.enviar()
        self.assertEqual(self.rascunho["targetPublishMode"], "Manual")
        self.assertEqual([p["fileStatus"] for p in self.rascunho["applicationPackages"]],
                         ["PendingDelete", "PendingUpload"])
        self.upload.assert_called_once_with(self.rascunho["fileUploadUrl"], Path("novo.appx"))
        self.api.assert_called_with("POST", "/submissions/2/commit")

    def test_nao_substitui_rascunho_pendente(self):
        self.produto["pendingApplicationSubmission"] = {"id": "2"}
        with self.assertRaises(SystemExit):
            self.enviar()
        self.api.assert_called_once_with("GET", "")

    def test_recusa_versao_igual(self):
        with self.assertRaises(SystemExit):
            self.enviar("1.5.0.0")
        self.assertEqual(self.api.call_count, 2)

    def test_interrompe_se_a_store_nao_reter_a_publicacao(self):
        self.releitura["targetPublishMode"] = "Immediate"
        with self.assertRaises(SystemExit):
            self.enviar()
        self.api.assert_called_with("GET", "/submissions/2")


if __name__ == "__main__":
    unittest.main()
