import { NextRequest, NextResponse } from "next/server";
import { repositoryPack } from "@/src/app/repositories/pack.repository";
import { repositoryPlatform } from "@/src/app/repositories/platform.repository";
import { isDiscordMode } from "@/src/app/types/discord.types";
import { IResponse } from "@/src/app/types/response";
import { adminDenied, getCurrentUser } from "@/src/app/utils/auth";
import {
    DISCORD_MAX_CONTENT,
    DISCORD_MAX_FILES,
    DISCORD_MODE_STATE,
    discordChannelsFor,
    discordMaxFileBytes,
    discordWebhookUrl,
    IDiscordEmbed,
    IDiscordFile,
    postToDiscord,
} from "@/src/app/utils/discord";
import logger, { jsonLog } from "@/src/app/utils/logger";
import { getStaticObject } from "@/src/app/utils/uploadS3";

// Formatos que Discord muestra con vista previa (AVIF no siempre se ve en todos los clientes).
const EXTENSIONS: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
};
// Los pósters se guardan con su extensión en la key (packs/<code>/poster/<slug>-<ts>.<ext>).
const POSTER_TYPES: Record<string, string> = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif',
};

const EMBED_COLOR = 0xe11d48;
const EMBED_DESCRIPTION_MAX = 300;

/**
 * Publica un pack en un canal de Discord (FormData: mode, channel, pack_id, content, embed?, poster_ids,
 * mention_everyone?, files). El canal es un nombre de DISCORD_WEBHOOKS; la URL del webhook nunca sale del servidor.
 * Según `mode`:
 * - `survey` (sugerencias): solo packs en borrador y solo en el canal de surveys (discordSurveysChannel).
 * - `publish`: solo packs publicados y en cualquier otro canal.
 * Además:
 * - `poster_ids`: pósters activos del pack (pack_platform) que se adjuntan, leídos del bucket static.
 * - `embed=1`: añade una tarjeta con el nombre, la descripción, el enlace y la imagen OG del pack
 *   (versión censurada del bucket público, `<code>/og/<num>.jpeg`, permitida por el WAF).
 * Pósters + imágenes subidas no pueden pasar de DISCORD_MAX_FILES.
 */
export async function POST(request: NextRequest) {
    try {
        const denied = await adminDenied();
        if (denied) {
            return denied;
        }
        const formData = await request.formData();
        const mode = formData.get('mode');
        const channel = String(formData.get('channel') ?? '');
        const content = String(formData.get('content') ?? '').trim();
        const packIdRaw = formData.get('pack_id');
        const pack_id = packIdRaw !== null && packIdRaw !== '' ? Number(packIdRaw) : null;
        const withEmbed = formData.get('embed') === '1';
        const posterIds = formData.getAll('poster_ids').map(Number).filter(Number.isInteger);
        const mentionEveryone = formData.get('mention_everyone') === '1';
        const files = formData.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);

        if (!isDiscordMode(mode)) {
            return NextResponse.json({ success: false, message: 'Modo no válido' }, { status: 400 });
        }
        const webhookUrl = discordChannelsFor(mode).includes(channel) ? discordWebhookUrl(channel) : null;
        if (webhookUrl === null) {
            return NextResponse.json({ success: false, message: 'Canal no válido para este tipo de publicación' }, { status: 400 });
        }
        if (pack_id === null || !Number.isInteger(pack_id)) {
            return NextResponse.json({ success: false, message: 'Elige un pack' }, { status: 400 });
        }
        const pack = await repositoryPack.findDiscordTemplate(pack_id);
        if (pack === null) {
            return NextResponse.json({ success: false, message: 'El pack no existe' }, { status: 404 });
        }
        if (pack.state_pack_id !== DISCORD_MODE_STATE[mode]) {
            return NextResponse.json({ success: false, message: mode === 'survey' ? 'El pack no está en borrador' : 'El pack no está publicado' }, { status: 409 });
        }
        if (content.length > DISCORD_MAX_CONTENT) {
            return NextResponse.json({ success: false, message: `El mensaje no puede pasar de ${DISCORD_MAX_CONTENT} caracteres` }, { status: 400 });
        }
        if (files.length + posterIds.length > DISCORD_MAX_FILES) {
            return NextResponse.json({ success: false, message: `Máximo ${DISCORD_MAX_FILES} imágenes por mensaje` }, { status: 400 });
        }
        const maxBytes = discordMaxFileBytes();
        const attachments: IDiscordFile[] = [];
        for (const [i, file] of files.entries()) {
            const extension = EXTENSIONS[file.type];
            if (extension === undefined) {
                return NextResponse.json({ success: false, message: `"${file.name}": formato no válido (usa JPG, PNG, WEBP o GIF)` }, { status: 400 });
            }
            if (file.size > maxBytes) {
                return NextResponse.json({ success: false, message: `"${file.name}" supera los ${Math.round(maxBytes / 1024 / 1024)} MB` }, { status: 400 });
            }
            attachments.push({ name: `imagen-${i + 1}.${extension}`, data: file });
        }

        const embeds: IDiscordEmbed[] = [];
        if (posterIds.length > 0) {
            const posters = await repositoryPlatform.findActivePosterKeys(pack_id, posterIds);
            const posterFiles: IDiscordFile[] = [];
            for (const [i, poster] of posters.entries()) {
                const extension = poster.poster.split('?')[0].split('.').pop()?.toLowerCase() ?? '';
                const { data, contentType } = await getStaticObject(poster.poster);
                if (data.byteLength > maxBytes) {
                    return NextResponse.json({ success: false, message: `Un póster supera los ${Math.round(maxBytes / 1024 / 1024)} MB` }, { status: 400 });
                }
                const type = contentType ?? POSTER_TYPES[extension] ?? 'application/octet-stream';
                posterFiles.push({ name: `poster-${i + 1}.${extension || 'jpg'}`, data: new Blob([data as BlobPart], { type }) });
            }
            // Los pósters van primero, antes de las imágenes subidas a mano.
            attachments.unshift(...posterFiles);
        }
        if (withEmbed) {
            const meta = await repositoryPack.findPackMeta(pack.code);
            if (meta === null) {
                return NextResponse.json({ success: false, message: 'El pack no existe' }, { status: 404 });
            }
            const description = meta.description.length > EMBED_DESCRIPTION_MAX
                ? `${meta.description.slice(0, EMBED_DESCRIPTION_MAX - 1)}…`
                : meta.description;
            embeds.push({
                title: meta.name,
                description: description || undefined,
                url: `${process.env.URL_BASE}/pack/${pack.code}`,
                color: EMBED_COLOR,
                image: meta.image ? { url: meta.image } : undefined,
            });
        }

        if (content === '' && attachments.length === 0 && embeds.length === 0) {
            return NextResponse.json({ success: false, message: 'Escribe un mensaje, añade la tarjeta del pack o elige imágenes' }, { status: 400 });
        }

        const messageId = await postToDiscord(webhookUrl, { content, embeds, mentionEveryone }, attachments);
        const admin = await getCurrentUser();
        logger.info(`/api/admin/discord PUBLICADO (${mode}) por admin=${admin?.user_id} canal=${jsonLog(channel)} pack=${pack_id} tarjeta=${withEmbed} imagenes=${attachments.length} mensaje=${messageId}`)

        const resp: IResponse<{ message_id: string }> = { data: { message_id: messageId }, message: 'Publicado en Discord', success: true };
        return NextResponse.json(resp, { status: 200 });
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Error del servidor';
        logger.error(`/api/admin/discord POST ${jsonLog(message)}`)
        return NextResponse.json({ success: false, message }, { status: 500 });
    }
}
