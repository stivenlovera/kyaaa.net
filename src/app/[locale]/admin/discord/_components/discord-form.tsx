'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { FaXmark } from 'react-icons/fa6'
import { useToast } from '@/src/providers/toastProvider'
import { IPackOption } from '@/src/app/types/pack.types'
import { IResponse } from '@/src/app/types/response'
import API from '@/src/providers/api'

// Deben coincidir con los límites de la ruta /api/admin/discord (utils/discord.ts).
const MAX_FILES = 10
const MAX_CONTENT = 2000
const ACCEPT = 'image/jpeg,image/png,image/webp,image/gif'

interface DiscordFormProps {
    channels: string[]
    packs: IPackOption[]
    maxFileBytes: number
}

export const DiscordForm = ({ channels, packs, maxFileBytes }: DiscordFormProps) => {
    const { showToast } = useToast()
    const [channel, setChannel] = useState(channels[0])
    const [packId, setPackId] = useState(0)
    const [content, setContent] = useState('')
    const [mentionEveryone, setMentionEveryone] = useState(false)
    const [files, setFiles] = useState<File[]>([])
    const [error, setError] = useState<string | null>(null)
    const [isPending, setIsPending] = useState(false)
    const inputRef = useRef<HTMLInputElement>(null)

    const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files])
    useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews])

    const maxMb = Math.round(maxFileBytes / 1024 / 1024)

    const addFiles = (list: FileList | null) => {
        if (list === null) return
        setError(null)
        const incoming = [...list]
        const tooBig = incoming.find((f) => f.size > maxFileBytes)
        if (tooBig) {
            setError(`"${tooBig.name}" supera los ${maxMb} MB`)
            return
        }
        const next = [...files, ...incoming]
        if (next.length > MAX_FILES) {
            setError(`Máximo ${MAX_FILES} imágenes por mensaje: se quitaron las sobrantes`)
        }
        setFiles(next.slice(0, MAX_FILES))
        if (inputRef.current) inputRef.current.value = ''
    }

    const removeFile = (index: number) => {
        setFiles((current) => current.filter((_, i) => i !== index))
    }

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault()
        setError(null)
        if (content.trim() === '' && packId === 0 && files.length === 0) {
            setError('Escribe un mensaje, elige un pack o añade imágenes')
            return
        }
        const formData = new FormData()
        formData.append('channel', channel)
        formData.append('content', content)
        if (packId !== 0) formData.append('pack_id', String(packId))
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
                setContent('')
                setPackId(0)
                setMentionEveryone(false)
                setFiles([])
            }
        } catch (err: any) {
            setError(err?.response?.data?.message || 'Error del servidor')
        } finally {
            setIsPending(false)
        }
    }

    return (
        <form onSubmit={handleSubmit} className='grid grid-cols-1 gap-4'>
            <div className='grid grid-cols-1 sm:grid-cols-2 gap-4'>
                <div>
                    <label htmlFor='channel' className='block text-xs font-medium mb-1'>Canal</label>
                    <select id='channel' className='w-full' value={channel} onChange={(e) => setChannel(e.currentTarget.value)} disabled={isPending}>
                        {channels.map((c) => <option key={c} value={c}>#{c}</option>)}
                    </select>
                </div>
                <div>
                    <label htmlFor='pack_id' className='block text-xs font-medium mb-1'>Anunciar pack (opcional)</label>
                    <select id='pack_id' className='w-full' value={packId} onChange={(e) => setPackId(Number(e.currentTarget.value))} disabled={isPending}>
                        <option value={0}>Ninguno</option>
                        {packs.map((p) => <option key={p.pack_id} value={p.pack_id}>{p.name} ({p.code})</option>)}
                    </select>
                </div>
            </div>
            {packId !== 0 && (
                <p className='text-xs text-neutral-400'>
                    Se añade una tarjeta con el nombre, la descripción, el enlace y la imagen de vista previa (censurada) del pack.
                </p>
            )}

            <div>
                <label htmlFor='content' className='block text-xs font-medium mb-1'>
                    Mensaje <span className='text-neutral-400'>({content.length}/{MAX_CONTENT}) · admite Markdown de Discord</span>
                </label>
                <textarea
                    id='content'
                    className='w-full'
                    rows={6}
                    maxLength={MAX_CONTENT}
                    value={content}
                    onChange={(e) => setContent(e.currentTarget.value)}
                    disabled={isPending}
                />
            </div>

            <div>
                <label htmlFor='files' className='block text-xs font-medium mb-1'>
                    Imágenes ({files.length}/{MAX_FILES}) · JPG, PNG, WEBP o GIF, máx. {maxMb} MB cada una
                </label>
                <input
                    id='files'
                    ref={inputRef}
                    className='w-full'
                    type='file'
                    accept={ACCEPT}
                    multiple
                    onChange={(e) => addFiles(e.currentTarget.files)}
                    disabled={isPending || files.length >= MAX_FILES}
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
                                    disabled={isPending}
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
                <input type='checkbox' checked={mentionEveryone} onChange={(e) => setMentionEveryone(e.currentTarget.checked)} disabled={isPending} />
                Notificar a todos si el mensaje incluye @everyone o @here
            </label>

            {error && <p className='text-sm text-red-500'>{error}</p>}

            <button className='btn-primary w-full' type='submit' disabled={isPending}>
                {isPending ? 'Publicando…' : 'Publicar en Discord'}
            </button>
        </form>
    )
}
