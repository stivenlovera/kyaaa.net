import Link from 'next/link'
import { requireAdminPage } from '@/src/app/utils/auth'
import { repositoryPack } from '@/src/app/repositories/pack.repository'
import { DiscordMode, isDiscordMode } from '@/src/app/types/discord.types'
import { DISCORD_MODE_STATE, discordChannelNames, discordChannelsFor, discordMaxFileBytes } from '@/src/app/utils/discord'
import { AdminBreadcrumb } from '../_components/breadcrumb'
import { DiscordForm } from './_components/discord-form'

export const dynamic = 'force-dynamic'

const TABS: { mode: DiscordMode, label: string, help: string }[] = [
    {
        mode: 'survey',
        label: 'Sugerencias',
        help: 'Anuncia en el canal de surveys un pack en borrador que entra a votación.',
    },
    {
        mode: 'publish',
        label: 'Publicar pack',
        help: 'Anuncia un pack publicado en cualquier otro canal.',
    },
]

interface AdminDiscordPageProps {
    searchParams: Promise<{ mode?: string }>
}

export default async function Page({ searchParams }: AdminDiscordPageProps) {
    await requireAdminPage()
    const { mode: modeParam } = await searchParams
    const mode: DiscordMode = isDiscordMode(modeParam) ? modeParam : 'survey'
    const tab = TABS.find((t) => t.mode === mode)!

    // Solo los nombres de los canales: las URLs de los webhooks no salen del servidor.
    const anyChannel = discordChannelNames().length > 0
    const channels = discordChannelsFor(mode)
    const packs = await repositoryPack.findOptions(DISCORD_MODE_STATE[mode])

    return (
        <div className='px-2 py-2 md:px-10 lg:px-20 xl:px-64 2xl:px-72 md:py-5 lg:py-10 xl:py-14'>
            <AdminBreadcrumb items={[{ label: 'Discord' }]} />
            <div className='card'>
                <h1 className='text-center text-2xl md:text-3xl font-bold pb-3'>Publicar en Discord</h1>
                <nav className='grid grid-cols-2 gap-2 pb-2' aria-label='Tipo de publicación'>
                    {TABS.map((t) => (
                        <Link
                            key={t.mode}
                            href={`/admin/discord?mode=${t.mode}`}
                            className={`btn-primary w-full ${t.mode === mode ? '' : 'opacity-50'}`}
                            aria-current={t.mode === mode ? 'page' : undefined}
                        >
                            {t.label}
                        </Link>
                    ))}
                </nav>
                <p className='text-xs text-neutral-400 text-center pb-4'>{tab.help}</p>

                {!anyChannel ? (
                    <p className='text-sm text-center'>
                        No hay canales configurados. Define la variable de servidor <code>DISCORD_WEBHOOKS</code> con el
                        formato <code>nombre=URL_del_webhook;otro=URL</code> y reinicia la app.
                    </p>
                ) : channels.length === 0 ? (
                    <p className='text-sm text-center'>
                        {mode === 'survey'
                            ? <>No se encontró el canal de surveys: añade a <code>DISCORD_WEBHOOKS</code> un canal cuyo nombre contenga &quot;surveys&quot; o indica su nombre exacto en <code>DISCORD_SURVEYS_CHANNEL</code>.</>
                            : <>No hay más canales que el de surveys: añade otro a <code>DISCORD_WEBHOOKS</code>.</>}
                    </p>
                ) : packs.length === 0 ? (
                    <p className='text-sm text-center'>
                        {mode === 'survey' ? 'No hay packs en borrador.' : 'No hay packs publicados.'}
                    </p>
                ) : (
                    // key: al cambiar de pestaña el formulario empieza de cero.
                    <DiscordForm key={mode} mode={mode} channels={channels} packs={packs} maxFileBytes={discordMaxFileBytes()} />
                )}
            </div>
        </div>
    )
}
