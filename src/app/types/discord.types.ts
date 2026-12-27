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
