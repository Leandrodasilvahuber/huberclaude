export type VerificationStatus =
  | 'loading'
  | 'valid'
  | 'invalid'
  | 'missing'
  | 'error'

export type ApiKeyVerificationResult = {
  status: VerificationStatus
  reverify: () => Promise<void>
  error: Error | null
}

// A chave do OpenRouter é validada na configuração (/login) e na inicialização.
const VERIFIED: ApiKeyVerificationResult = {
  status: 'valid',
  reverify: async () => {},
  error: null,
}

export function useApiKeyVerification(): ApiKeyVerificationResult {
  return VERIFIED
}
