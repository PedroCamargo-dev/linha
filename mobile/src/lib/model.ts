// Contrato imutável do modelo do separador (htdemucs 6s fp16).
// Estes valores são a fonte da verdade: o Kotlin repete os mesmos em ModelRepository.kt.

/** Nome do arquivo do modelo no diretório `models` do app. */
export const MODEL = {
  fileName: 'htdemucs_6s_fp16weights.onnx',
  url: 'https://huggingface.co/StemSplitio/htdemucs-6s-onnx/resolve/main/htdemucs_6s_fp16weights.onnx?download=true',
  bytes: 136_428_532,
  sha256: '7ce55792e2231c93fbf92de95f5fd5b3a5e6c89f7db690dfd693e8f1dce56869',
  version: 'htdemucs_6s-fp16-2026-05',
} as const

/** Rótulo em MB decimais, pt-BR, uma casa: `formatMB(136428532) === '136,4 MB'`. Pura. */
export function formatMB(bytes: number): string {
  const mb = bytes / 1_000_000
  return `${mb.toFixed(1).replace('.', ',')} MB`
}
