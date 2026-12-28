// Publicación en canales de Discord mediante webhooks. Solo para el servidor: las URLs de los webhooks
// son secretas (quien las tenga puede publicar en el canal) y nunca deben llegar al cliente.
//
// Los canales salen de la variable de servidor DISCORD_WEBHOOKS, con el formato
//   nombre=https://discord.com/api/webhooks/<id>/<token>;otro-nombre=https://...
// El admin solo ve y envía el nombre; la URL se resuelve aquí.
import { DiscordMode } from '../types/discord.types';
import { STATE_PACK } from './page-access';

/** Máximo de adjuntos por mensaje que admite Discord. */
export const DISCORD_MAX_FILES = 10;
/** Máximo de caracteres de `content` que admite Discord. */
export const DISCORD_MAX_CONTENT = 2000;
/** Tamaño máximo por archivo, en MB. Sin boost el servidor acepta ~10 MB; se puede subir con DISCORD_MAX_FILE_MB. */
export function discordMaxFileBytes(): number {
    const mb = Number(process.env.DISCORD_MAX_FILE_MB);
    return (Number.isFinite(mb) && mb > 0 ? mb : 10) * 1024 * 1024;
}

const WEBHOOK_PREFIXES = ['https://discord.com/api/webhooks/', 'https://discordapp.com/api/webhooks/'];

/** Canales configurados (nombre → URL del webhook). Ignora las entradas mal formadas. */
function discordChannels(): Map<string, string> {
    const channels = new Map<string, string>();
    for (const entry of (process.env.DISCORD_WEBHOOKS ?? '').split(/[;\n]/)) {
        const index = entry.indexOf('=');
        if (index <= 0) continue;
        const name = entry.slice(0, index).trim();
        const url = entry.slice(index + 1).trim();
        if (name !== '' && WEBHOOK_PREFIXES.some((p) => url.startsWith(p))) {
            channels.set(name, url);
        }
    }
    return channels;
}

/** Nombres de los canales configurados. */
export function discordChannelNames(): string[] {
    return [...discordChannels().keys()];
}

/**
 * Canal de las sugerencias (packs en votación). Por nombre exacto en DISCORD_SURVEYS_CHANNEL o, si no está
 * definida, el primer canal cuyo nombre contiene "survey" (los nombres pueden llevar emojis, p. ej. `│📋│surveys`).
 */
export function discordSurveysChannel(): string | null {
    const names = discordChannelNames();
    const configured = process.env.DISCORD_SURVEYS_CHANNEL?.trim();
    if (configured) {
        return names.includes(configured) ? configured : null;
    }
    return names.find((n) => n.toLowerCase().includes('survey')) ?? null;
}

/** Canales en los que se puede publicar en cada modo: el de sugerencias solo en el suyo; el resto en los demás. */
export function discordChannelsFor(mode: DiscordMode): string[] {
    const surveys = discordSurveysChannel();
    if (mode === 'survey') {
        return surveys ? [surveys] : [];
    }
    return discordChannelNames().filter((n) => n !== surveys);
}

export function discordWebhookUrl(channel: string): string | null {
    return discordChannels().get(channel) ?? null;
}

/** Estado que debe tener el pack en cada modo: borrador (en votación) o publicado. */
export const DISCORD_MODE_STATE: Record<DiscordMode, number> = {
    survey: STATE_PACK.DRAFT,
    publish: STATE_PACK.PUBLISHED,
};

interface IPackTemplateData {
    name: string
    code: string
    description: string
    pack_character: { character: { name: string } }[]
    pack_serie: { serie: { name: string } }[]
    pack_label: { label: { name: string } }[]
}

/**
 * Mensaje por defecto al elegir un pack en /admin/discord, según el modo: anuncio de votación (borradores)
 * o de pack publicado. Las líneas sin datos (descripción, series, personajes o etiquetas) se omiten.
 */
export function packDiscordTemplate(mode: DiscordMode, pack: IPackTemplateData, urlBase: string): string {
    const characters = pack.pack_character.map((c) => c.character.name).join(', ');
    const series = pack.pack_serie.map((s) => s.serie.name).join(', ');
    const labels = pack.pack_label.map((l) => l.label.name).join(', ');
    const body = [
        mode === 'survey'
            ? 'Hola, de acuerdo a sus sugerencias entra a votación el pack de:'
            : '¡Nuevo pack disponible en kyaaa!',
        `**${pack.name}**`,
        pack.description.trim(),
        series && `**Serie:** ${series}`,
        characters && `**Personaje:** ${characters}`,
        labels && `**Etiqueta:** ${labels}`,
    ].filter((line) => line !== '').join('\n');
    const url = `${urlBase}/pack/${pack.code}`;
    // Línea en blanco antes del enlace.
    return mode === 'survey'
        ? `${body}\n\nParticipa de la votación en el siguiente link: ${url}`
        : `${body}\n\nMíralo en el siguiente link: ${url}`;
}

export interface IDiscordEmbed {
    title?: string
    description?: string
    url?: string
    color?: number
    image?: { url: string }
    footer?: { text: string }
}

export interface IDiscordMessage {
    content?: string
    embeds?: IDiscordEmbed[]
    /** Si se permite que @everyone / @here notifiquen. Por defecto no se notifica a nadie. */
    mentionEveryone?: boolean
}

export interface IDiscordFile {
    name: string
    data: Blob
}

/**
 * Publica un mensaje (texto, embeds y adjuntos) en el webhook. Devuelve el id del mensaje creado.
 * Lanza un error con el mensaje de Discord si la publicación falla.
 */
export async function postToDiscord(webhookUrl: string, message: IDiscordMessage, files: IDiscordFile[] = []): Promise<string> {
    const payload = {
        content: message.content || undefined,
        embeds: message.embeds?.length ? message.embeds : undefined,
        allowed_mentions: { parse: message.mentionEveryone ? ['everyone'] : [] },
        attachments: files.map((f, id) => ({ id, filename: f.name })),
    };
    const form = new FormData();
    form.append('payload_json', JSON.stringify(payload));
    files.forEach((f, i) => form.append(`files[${i}]`, f.data, f.name));

    const res = await fetch(`${webhookUrl}?wait=true`, { method: 'POST', body: form });
    if (!res.ok) {
        const text = await res.text();
        if (res.status === 413) {
            throw new Error('Discord rechazó los archivos por tamaño (413). Envía menos imágenes o más ligeras.');
        }
        throw new Error(`Discord respondió ${res.status}: ${text.slice(0, 300)}`);
    }
    const data: { id: string } = await res.json();
    return data.id;
}
