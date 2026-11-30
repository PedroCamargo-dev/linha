// Tela "Sobre": versão, licença não comercial e atribuições do modelo/runtime.
// O app é non-commercial; Demucs, o modelo htdemucs_6s e o ONNX Runtime são MIT.

import ScreenHeader from '../components/ScreenHeader'
import { APP_VERSION } from '../lib/device'
import { MODEL } from '../lib/model'

export interface AboutScreenProps {
  /** Volta para a Home. */
  onBack: () => void
}

export default function AboutScreen({ onBack }: AboutScreenProps) {
  return (
    <main className="mobile-board about-screen">
      <ScreenHeader title="Sobre" onBack={onBack} />

      <section className="home-body" aria-label="Sobre">
        <div className="about-heading">
          <h2 className="model-title">Linha</h2>
          <p className="model-note">Versão {APP_VERSION}</p>
        </div>

        <div className="about-group">
          <h2 className="section-title">Licença</h2>
          <p className="about-text">
            O Linha é um aplicativo não comercial. Você pode usar, estudar e
            compartilhar o código para fins pessoais, educacionais ou sem fins
            lucrativos, mantendo esta licença e o crédito ao autor. Não é
            permitido vender, licenciar nem usar o app em produtos ou serviços
            pagos.
          </p>
        </div>

        <div className="about-group">
          <h2 className="section-title">Atribuições</h2>
          <ul className="about-list">
            <li>
              Demucs — separação de fontes de áudio, licença MIT.
            </li>
            <li>
              Modelo {MODEL.fileName} (htdemucs_6s fp16), derivado do Demucs e
              distribuído por StemSplitio, licença MIT.
            </li>
            <li>
              ONNX Runtime — execução do modelo no aparelho, Microsoft, licença
              MIT.
            </li>
          </ul>
        </div>
      </section>
    </main>
  )
}
