import { NextRequest, NextResponse } from "next/server";
import { repositoryPack } from "@/src/app/repositories/pack.repository";
import { repositoryPlatform } from "@/src/app/repositories/platform.repository";
import { IDiscordPackTemplate, isDiscordMode } from "@/src/app/types/discord.types";
import { IResponse } from "@/src/app/types/response";
import { adminDenied } from "@/src/app/utils/auth";
import { DISCORD_MODE_STATE, packDiscordTemplate } from "@/src/app/utils/discord";
import logger, { jsonLog } from "@/src/app/utils/logger";

// GET ?mode=survey|publish&pack_id= → plantilla del mensaje y pósters del pack para /admin/discord.
// El pack debe estar en el estado del modo (borrador para sugerencias, publicado para publicar).
export async function GET(request: NextRequest) {
    try {
        const denied = await adminDenied();
        if (denied) {
            return denied;
        }
        const mode = request.nextUrl.searchParams.get('mode');
        if (!isDiscordMode(mode)) {
            return NextResponse.json({ success: false, message: 'Modo no válido' }, { status: 400 });
        }
        const pack_id = Number(request.nextUrl.searchParams.get('pack_id'));
        if (!Number.isInteger(pack_id)) {
            return NextResponse.json({ success: false, message: 'Pack no válido' }, { status: 400 });
        }
        const pack = await repositoryPack.findDiscordTemplate(pack_id);
        if (pack === null) {
            return NextResponse.json({ success: false, message: 'El pack no existe' }, { status: 404 });
        }
        if (pack.state_pack_id !== DISCORD_MODE_STATE[mode]) {
            return NextResponse.json({ success: false, message: mode === 'survey' ? 'El pack no está en borrador' : 'El pack no está publicado' }, { status: 409 });
        }
        const posters = await repositoryPlatform.findByPack(pack_id);
        const resp: IResponse<IDiscordPackTemplate> = {
            data: {
                content: packDiscordTemplate(mode, pack, process.env.URL_BASE ?? ''),
                posters: posters.map((p) => ({ pack_platform_id: p.pack_platform_id, url: p.poster, platform: p.platform.name })),
            },
            message: '',
            success: true,
        };
        return NextResponse.json(resp, { status: 200 });
    } catch (error) {
        logger.error(`/api/admin/discord/pack GET ${jsonLog(error instanceof Error ? error.message : error)}`)
        return NextResponse.json({ success: false, message: 'Error del servidor' }, { status: 500 });
    }
}
