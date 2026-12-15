/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 默认 /api/v1，由 Vite 代理到后端；部署时可改为完整地址。 */
  readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
