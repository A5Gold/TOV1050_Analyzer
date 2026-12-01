/// <reference types="vite/client" />

declare const __TOV1050_BACKEND_HEALTH_URL__: string;

interface Window {
  electronAPI: {
    openFile: () => Promise<string | null>;
    saveFile: (
      data: ArrayBuffer,
      defaultName: string,
    ) => Promise<{ success: boolean; filePath?: string; error?: string }>;
  };
}
