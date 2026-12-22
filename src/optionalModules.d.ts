/**
 * Ambient declarations for optional/native packages that are loaded lazily or
 * kept external by the bundled build. These declarations describe only the
 * surface used by this repository so `tsc --noEmit` can typecheck without the
 * optional packages installed.
 */

declare module 'asciichart' {
  export function plot(
    series: number[] | number[][],
    options?: {
      height?: number
      colors?: string[]
      format?: (value: number) => string
    },
  ): string
}

declare module 'plist' {
  export function parse(input: string): Record<string, unknown>
}

declare module 'cacache' {
  export const ls: {
    stream(path: string): AsyncIterable<{ key: string; time: number }>
  }

  export const rm: {
    entry(path: string, key: string): Promise<void>
  }
}

declare module 'url-handler-napi' {
  export function waitForUrlEvent(timeoutMs: number): string | null
}

declare module 'audio-capture-napi' {
  export function isNativeAudioAvailable(): boolean
  export function isNativeRecordingActive(): boolean
  export function startNativeRecording(
    onData: (data: Buffer) => void,
    onEnd: () => void,
  ): boolean
  export function stopNativeRecording(): void
  export function startRecording(options: unknown): Promise<unknown>
  export function stopRecording(): Promise<unknown>
  export const cancelRecording: (() => Promise<void>) | undefined
}

declare module 'image-processor-napi' {
  type SharpInstance = {
    metadata(): Promise<{ width: number; height: number; format: string }>
    resize(
      width: number,
      height: number,
      options?: { fit?: string; withoutEnlargement?: boolean },
    ): SharpInstance
    jpeg(options?: { quality?: number }): SharpInstance
    png(options?: {
      compressionLevel?: number
      palette?: boolean
      colors?: number
    }): SharpInstance
    webp(options?: { quality?: number }): SharpInstance
    toBuffer(): Promise<Buffer>
  }

  type SharpFunction = (input: Buffer) => SharpInstance
  type ClipboardImage = {
    png: Buffer
    width: number
    height: number
    originalWidth: number
    originalHeight: number
  }

  export const __stub: boolean | undefined
  export const sharp: SharpFunction
  export default sharp

  export function getNativeModule():
    | {
        hasClipboardImage?: () => boolean
        readClipboardImage?: (
          maxWidth: number,
          maxHeight: number,
        ) => ClipboardImage | null
      }
    | undefined
}

declare module '@anthropic-ai/mcpb' {
  export type McpbUserConfigurationOption = {
    type: 'string' | 'number' | 'boolean' | 'file' | 'directory' | string
    title?: string
    required?: boolean
    default?: string | number | boolean | string[]
    multiple?: boolean
    min?: number
    max?: number
    sensitive?: boolean
  }

  export type McpbManifest = {
    name: string
    version?: string
    author: { name: string }
    server?: unknown
    user_config?: Record<string, McpbUserConfigurationOption>
  }

  export const McpbManifestSchema: {
    safeParse(input: unknown):
      | { success: true; data: McpbManifest }
      | {
          success: false
          error: {
            flatten(): {
              fieldErrors: Record<string, string[] | undefined>
              formErrors?: string[]
            }
          }
        }
  }

  export function getMcpConfigForManifest(input: {
    manifest: McpbManifest
    extensionPath: string
    systemDirs: unknown
    userConfig: Record<string, string | number | boolean | string[]>
    pathSeparator: string
  }): Promise<unknown>
}

