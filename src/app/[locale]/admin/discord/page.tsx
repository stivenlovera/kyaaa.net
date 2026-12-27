import { requireAdminPage } from '@/src/app/utils/auth'
import { repositoryPack } from '@/src/app/repositories/pack.repository'
import { discordChannelNames, discordMaxFileBytes } from '@/src/app/utils/discord'
import { AdminBreadcrumb } from '../_components/breadcrumb'
import { DiscordForm } from './_components/discord-form'

export const dynamic = 'force-dynamic'

export default async function Page() {
    await requireAdminPage()
    // Solo los nombres de los canales: las URLs de los webhooks no salen del servidor.
    const channels = discordChannelNames()
    const packs = await repositoryPack.findOptions()

    return (
        <div className='px-2 py-2 md:px-10 lg:px-20 xl:px-64 2xl:px-72 md:py-5 lg:py-10 xl:py-14'>
            <AdminBreadcrumb items={[{ label: 'Discord' }]} />
            <div className='card'>
                <h1 className='text-center text-2xl md:text-3xl font-bold pb-3'>Publicar en Discord</h1>
                {channels.length === 0 ? (
                    <p className='text-sm text-center'>
                        No hay canales configurados. Define la variable de servidor <code>DISCORD_WEBHOOKS</code> con el
                        formato <code>nombre=URL_del_webhook;otro=URL</code> y reinicia la app.
                    </p>
                ) : (
                    <DiscordForm channels={channels} packs={packs} maxFileBytes={discordMaxFileBytes()} />
                )}
            </div>
        </div>
    )
}
