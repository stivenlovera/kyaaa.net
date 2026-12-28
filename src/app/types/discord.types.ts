/** Modos de /admin/discord: sugerencias (packs en borrador, canal de surveys) o publicar (packs publicados). */
export const DISCORD_MODES = ['survey', 'publish'] as const;
export type DiscordMode = typeof DISCORD_MODES[number];

export function isDiscordMode(value: unknown): value is DiscordMode {
    return DISCORD_MODES.includes(value as DiscordMode);
}

/** Respuesta de GET /api/admin/discord/pack: plantilla del mensaje y pósters de un pack. */
export interface IDiscordPackTemplate {
    /** Mensaje por defecto (plantilla de votación), editable en el formulario. */
    content: string
    /** Pósters activos del pack (pack_platform), los mismos que muestra /participate. */
    posters: IDiscordPoster[]
}

export interface IDiscordPoster {
    pack_platform_id: number
    /** URL pública del póster (bucket static), para la vista previa. */
    url: string
    platform: string
}
