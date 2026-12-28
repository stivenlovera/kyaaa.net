'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { FaCheck, FaXmark } from 'react-icons/fa6'
import { useToast } from '@/src/providers/toastProvider'
import { DiscordMode, IDiscordPackTemplate, IDiscordPoster } from '@/src/app/types/discord.types'
import { IPackOption } from '@/src/app/types/pack.types'
import { IResponse } from '@/src/app/types/response'
import API from '@/src/providers/api'

// Deben coincidir con los límites de la ruta /api/admin/discord (utils/discord.ts).
const MAX_FILES = 10
const MAX_CONTENT = 2000
const ACCEPT = 'image/jpeg,image/png,image/webp,image/gif'

interface DiscordFormProps {
    /** survey: packs en borrador al canal de surveys; publish: packs publicados a los demás canales. */
    mode: DiscordMode
    /** Canales permitidos en este modo (en sugerencias, solo el de surveys). */
    channels: string[]
    packs: IPackOption[]
    maxFileBytes: number
}

export const DiscordForm = ({ mode, channels, packs, maxFileBytes }: DiscordFormProps) => {
    const { showToast } = useToast()
    const [channel, setChannel] = useState(channels[0])
    const [packId, setPackId] = useState(0)
    const [content, setContent] = useState('')
    // Última plantilla insertada: si el mensaje sigue igual, al cambiar de pack se reemplaza sin preguntar.
    const [template, setTemplate] = useState<string | null>(null)
    const [posters, setPosters] = useState<IDiscordPoster[]>([])
    const [selectedPosters, setSelectedPosters] = useState<number[]>([])
    const [withEmbed, setWithEmbed] = useState(false)
    const [loadingPack, setLoadingPack] = useState(false)
    const [mentionEveryone, setMentionEveryone] = useState(false)
    const [files, setFiles] = useState<File[]>([])
    const [error, setError] = useState<string | null>(null)
    const [isPending, setIsPending] = useState(false)
    const inputRef = useRef<HTMLInputElement>(null)
    // Pack de la última petición: descarta respuestas de un pack que ya no está elegido.
    const requestedPack = useRef(0)

    const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files])
    useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews])

    const maxMb = Math.round(maxFileBytes / 1024 / 1024)
    const totalImages = files.length + selectedPosters.length
    const isUntouched = content.trim() === '' || content === template

    const selectPack = async (pack_id: number) => {
        setPackId(pack_id)
        setError(null)
        requestedPack.current = pack_id
        if (pack_id === 0) {
            if (isUntouched) setContent('')
            setTemplate(null)
            setPosters([])
            setSelectedPosters([])
            setWithEmbed(false)
            return
        }
        setLoadingPack(true)
        try {
            const { data } = await API.get<IResponse<IDiscordPackTemplate>>('/api/admin/discord/pack', { params: { mode, pack_id } })
            if (requestedPack.current !== pack_id || !data.success) return
            if (isUntouched) setContent(data.data.content)
            setTemplate(data.data.content)
            setPosters(data.data.posters)
            // Todos los pósters elegidos por defecto, sin pasar del máximo de imágenes del mensaje.
            setSelectedPosters(data.data.posters.slice(0, Math.max(0, MAX_FILES - files.length)).map((p) => p.pack_platform_id))
        } catch (err: any) {
            if (requestedPack.current === pack_id) setError(err?.response?.data?.message || 'No se pudo cargar el pack')
        } finally {
            if (requestedPack.current === pack_id) setLoadingPack(false)
        }
    }

    const togglePoster = (id: number) => {
        setError(null)
        if (selectedPosters.includes(id)) {
            setSelectedPosters(selectedPosters.filter((p) => p !== id))
        } else if (totalImages < MAX_FILES) {
            setSelectedPosters([...selectedPosters, id])
        } else {
            setError(`Máximo ${MAX_FILES} imágenes por mensaje`)
        }
    }

    const addFiles = (list: FileList | null) => {
        if (list === null) return
        setError(null)
        const incoming = [...list]
        const tooBig = incoming.find((f) => f.size > maxFileBytes)
        if (tooBig) {
            setError(`"${tooBig.name}" supera los ${maxMb} MB`)
            return
        }
        const room = MAX_FILES - selectedPosters.length
        const next = [...files, ...incoming]
        if (next.length > room) {
            setError(`Máximo ${MAX_FILES} imágenes por mensaje (contando los pósters): se quitaron las sobrantes`)
        }
        setFiles(next.slice(0, room))
        if (inputRef.current) inputRef.current.value = ''
    }

    const removeFile = (index: number) => {
        setFiles((current) => current.filter((_, i) => i !== index))
    }

    const reset = () => {
        requestedPack.current = 0
        setContent('')
        setPackId(0)
        setTemplate(null)
        setPosters([])
        setSelectedPosters([])
        setWithEmbed(false)
        setMentionEveryone(false)
        setFiles([])
    }

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault()
        setError(null)
        if (packId === 0) {
            setError('Elige un pack')
            return
        }
        if (content.trim() === '' && !withEmbed && totalImages === 0) {
            setError('Escribe un mensaje, añade la tarjeta del pack o elige imágenes')
            return
        }
        const formData = new FormData()
        formData.append('mode', mode)
        formData.append('channel', channel)
        formData.append('pack_id', String(packId))
        formData.append('content', content)
        if (withEmbed) formData.append('embed', '1')
        selectedPosters.forEach((id) => formData.append('poster_ids', String(id)))
        if (mentionEveryone) formData.append('mention_everyone', '1')
        files.forEach((f) => formData.append('files', f))

        setIsPending(true)
        try {
            // multipart explícito: con el Content-Type JSON por defecto, axios convertiría el FormData a JSON.
            const { data } = await API.post<IResponse<{ message_id: string }>>('/api/admin/discord', formData, {
                headers: { 'Content-Type': 'multipart/form-data' },
            })
            if (data.success) {
                showToast(`Publicado en #${channel}`)
                reset()
            }
        } catch (err: any) {
            setError(err?.response?.data?.message || 'Error del servidor')
        } finally {
            setIsPending(false)
        }
    }

    const busy = isPending || loadingPack

    return (
        <form onSubmit={handleSubmit} className='grid grid-cols-1 gap-4'>
            <div className='grid grid-cols-1 sm:grid-cols-2 gap-4'>
                <div>
                    <label htmlFor='channel' className='block text-xs font-medium mb-1'>Canal</label>
                    <select id='channel' className='w-full' value={channel} onChange={(e) => setChannel(e.currentTarget.value)} disabled={isPending || channels.length === 1}>
                        {channels.map((c) => <option key={c} value={c}>#{c}</option>)}
                    </select>
                </div>
                <div>
                    <label htmlFor='pack_id' className='block text-xs font-medium mb-1'>
                        {mode === 'survey' ? 'Pack en borrador' : 'Pack publicado'}
                    </label>
                    <select id='pack_id' className='w-full' value={packId} onChange={(e) => { void selectPack(Number(e.currentTarget.value)) }} disabled={isPending} required>
                        <option value={0}>Elegir…</option>
                        {packs.map((p) => <option key={p.pack_id} value={p.pack_id}>{p.name} ({p.code})</option>)}
                    </select>
                </div>
            </div>

            <div>
                <div className='flex items-end justify-between gap-2 mb-1'>
                    <label htmlFor='content' className='block text-xs font-medium'>
                        Mensaje <span className='text-neutral-400'>({content.length}/{MAX_CONTENT}) · admite Markdown de Discord</span>
                    </label>
                    {template !== null && content !== template && (
                        <button type='button' className='btn-primary' onClick={() => setContent(template)} disabled={busy}>
                            Usar plantilla del pack
                        </button>
                    )}
                </div>
                <textarea
                    id='content'
                    className='w-full'
                    rows={8}
                    maxLength={MAX_CONTENT}
                    value={content}
                    onChange={(e) => setContent(e.currentTarget.value)}
                    disabled={busy}
                />
            </div>

            {packId !== 0 && (
                <div>
                    <p className='block text-xs font-medium mb-1'>
                        Pósters del pack {loadingPack ? '(cargando…)' : `(${selectedPosters.length}/${posters.length} elegidos)`}
                    </p>
                    {!loadingPack && posters.length === 0 && (
                        <p className='text-xs text-neutral-400'>Este pack no tiene pósters activos.</p>
                    )}
                    {posters.length > 0 && (
                        <div className='grid grid-cols-3 sm:grid-cols-5 gap-2'>
                            {posters.map((p) => {
                                const selected = selectedPosters.includes(p.pack_platform_id)
                                return (
                                    <button
                                        key={p.pack_platform_id}
                                        type='button'
                                        className={`relative rounded overflow-hidden border-2 ${selected ? 'border-green-500' : 'border-transparent opacity-50'}`}
                                        onClick={() => togglePoster(p.pack_platform_id)}
                                        disabled={busy}
                                        aria-pressed={selected}
                                        title={p.platform}
                                    >
                                        <img src={p.url} alt={p.platform} className='w-full aspect-square object-cover' />
                                        {selected && (
                                            <span className='absolute top-1 right-1 rounded-full bg-green-500 p-1 text-xs text-white'><FaCheck /></span>
                                        )}
                                        <span className='absolute bottom-0 inset-x-0 bg-black/60 text-xs text-white truncate px-1'>{p.platform}</span>
                                    </button>
                                )
                            })}
                        </div>
                    )}
                    <label className='flex items-center gap-2 text-sm mt-3'>
                        <input type='checkbox' checked={withEmbed} onChange={(e) => setWithEmbed(e.currentTarget.checked)} disabled={busy} />
                        Añadir tarjeta del pack (nombre, descripción, enlace e imagen de vista previa censurada)
                    </label>
                </div>
            )}

            <div>
                <label htmlFor='files' className='block text-xs font-medium mb-1'>
                    Otras imágenes · {totalImages}/{MAX_FILES} en total · JPG, PNG, WEBP o GIF, máx. {maxMb} MB cada una
                </label>
                <input
                    id='files'
                    ref={inputRef}
                    className='w-full'
                    type='file'
                    accept={ACCEPT}
                    multiple
                    onChange={(e) => addFiles(e.currentTarget.files)}
                    disabled={busy || totalImages >= MAX_FILES}
                />
                {files.length > 0 && (
                    <div className='grid grid-cols-3 sm:grid-cols-5 gap-2 mt-3'>
                        {files.map((f, i) => (
                            <div key={previews[i]} className='relative'>
                                <img src={previews[i]} alt={f.name} className='w-full aspect-square object-cover rounded' />
                                <button
                                    type='button'
                                    className='btn-primary-icon rounded-full absolute top-1 right-1 text-red-500'
                                    onClick={() => removeFile(i)}
                                    disabled={busy}
                                    aria-label={`Quitar ${f.name}`}
                                >
                                    <FaXmark />
                                </button>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            <label className='flex items-center gap-2 text-sm'>
                <input type='checkbox' checked={mentionEveryone} onChange={(e) => setMentionEveryone(e.currentTarget.checked)} disabled={busy} />
                Notificar a todos si el mensaje incluye @everyone o @here
            </label>

            {error && <p className='text-sm text-red-500'>{error}</p>}

            <button className='btn-primary w-full' type='submit' disabled={busy}>
                {isPending ? 'Publicando…' : 'Publicar en Discord'}
            </button>
        </form>
    )
}
