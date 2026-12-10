/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string
  readonly VITE_WS_URL?: string
  /** "true" shows the experimental FleetPay (Arc + Circle USDC) panel. Off by default. */
  readonly VITE_ENABLE_PAYMENTS?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
