# CLAUDE.md

Este archivo ofrece orientación a Claude Code (claude.ai/code) cuando trabaja con el código de este repositorio.

## Comandos

- `npm run dev` — servidor de desarrollo en el puerto 3000
- `npm run build` / `npm start` — build de producción; `start` escucha en el puerto **80**
- `npm run lint` — ESLint (configuración flat en `eslint.config.mjs`)
- `npx prisma generate` — regenera el cliente de Prisma en `generated/prisma` (ignorado por git; hay que ejecutarlo después de `npm ci` y tras cualquier cambio en `prisma/schema.prisma`; el Dockerfile lo ejecuta antes de `next build`)

No hay suite de tests. No hay migraciones de Prisma en el repositorio; `data-base/schema.sql` y `prisma/schema.prisma` describen el esquema de MariaDB (solo estructura; los datos de ejemplo están en `data-base/population.sql`, que se ejecuta después). Los cambios de esquema van además como scripts en `data-base/migrations/`.

El despliegue es CI/CD con GitHub Actions (`.github/workflows/ci-cd.yml`): en cada PR y push a `master` corre lint + `tsc --noEmit` y construye la imagen; en push a `master` la publica en GHCR (`ghcr.io/stivenlovera/ia-kyaaa-net:<sha>`) y la despliega en CapRover con `caprover/deploy-from-github`. La imagen usa `output: 'standalone'` (`node server.js`) y no contiene secretos: solo las `NEXT_PUBLIC_*` se pasan como build args (desde las *Variables* del repo en GitHub, porque Next las incrusta en el cliente); el resto de variables se inyecta en runtime desde *App Configs* de CapRover. Una nueva variable de servidor solo hay que darla de alta en CapRover; una nueva `NEXT_PUBLIC_*` requiere además añadir el `ARG`/`ENV` en el `Dockerfile`, el `build-args` del workflow y la variable en GitHub. El lockfile debe estar sincronizado con el npm de `node:22` (`npm ci` falla si no).

## Stack

Next.js 16 (App Router, `output: 'standalone'`) + React 19, TypeScript, Tailwind 4, next-intl, Prisma 7 con el adaptador del driver MariaDB, jose para JWT, almacenamiento en Cloudflare R2 (compatible con S3; antes Contabo) mediante `@aws-sdk/client-s3`, PayPal y logging con winston. El sitio es un marketplace de "packs" de imágenes (explorar, marcar favoritos/me gusta, comprar, participar/votar). Los textos de la interfaz y los mensajes de validación están mayormente en español.

## Arquitectura

Todo el código fuente está en `src/`; el alias `@/*` apunta a la raíz del repositorio, por lo que los imports se ven así: `@/src/app/utils/auth`.

### Pipeline de peticiones (`src/proxy.ts`, `src/proxies/`)
"Proxy" de Next 16 (antes middleware). `proxy.ts` exporta un `proxy` que ejecuta `chainProxies([withI18n(), withAuth])` — el orden importa, y un eslabón de la cadena solo corta el flujo cuando devuelve una respuesta distinta de 200 o un rewrite. `withAuth` verifica la cookie `accessToken`: `/my-purchases`, `/favorites`, `/my-account` y `/my-tickets` redirigen a `/login` si no hay autenticación; `/login` y `/register` redirigen a `/` si el usuario ya está autenticado. Ten en cuenta que `proxy.ts` también tiene un export por defecto con el middleware simple de next-intl y que su `matcher` excluye `api`, `es` y `en`, por lo que el comportamiento con rutas con prefijo de idioma es sutil — revisa ambos antes de modificarlo.

### i18n
next-intl con los idiomas `es` (por defecto) y `en`; el routing está en `src/i18n/routing.ts` y los helpers de navegación (`Link`, `useRouter`, `redirect`…) se exportan desde `src/i18n/navigation.ts` — úsalos en lugar de `next/link`/`next/navigation` para enlaces que respeten el idioma. Los mensajes están en `public/locale/{locale}/common.json` (se cargan en `src/i18n/request.ts`). Las claves de `t('...')` están tipadas: `global.d.ts` declara `AppConfig.Messages` a partir de `en/common.json`, usando `public/locale/en/common.d.json.ts`, que genera el plugin de next-intl (`createMessagesDeclaration` en `next.config.ts`) al correr `dev`/`build` y que hay que subir junto con el JSON. Para recibir números, los argumentos van como `{count, number}`. Las páginas viven en `src/app/[locale]/` y el layout raíz de ahí conecta `AuthProvider`, `AxiosInterceptorProvider` y los providers de toast/alert, además de llamar a `setRequestLocale` para el renderizado estático.

### Capa de datos
- `prisma/schema.prisma` → el cliente se genera en `generated/prisma` (salida personalizada, importada por ruta relativa en `src/app/utils/prisma.ts`, que crea un `PrismaClient` singleton con el adaptador `PrismaMariaDb` a partir de `DATABASE_URL`). Los nombres de los modelos usan `Snake_Case` (p. ej. `prisma.like_Pack`).
- `src/app/repositories/*.repository.ts` — el único lugar que debería llamar a Prisma; se exportan como objetos simples (p. ej. `repositoryAuth`, `repositoryLikePack`). Los tipos compartidos viven en `src/app/types/`.

### Autenticación
Autenticación JWT propia, sin librerías de terceros. `src/app/utils/auth.ts` firma y verifica los tokens de acceso y de refresco (HS256, con secretos distintos) y guarda `accessToken`/`refreshToken` como cookies httpOnly. En el cliente: `AuthProvider` → hook `useAuth` (`src/common/useAuth.ts`) mantiene el usuario en el contexto (el usuario inicial se resuelve en el servidor, en el layout de `[locale]`, con `getCurrentUser()`); `AxiosInterceptorProvider` captura un 401 en la instancia compartida de axios (`src/providers/api.tsx`), llama a `/api/auth/refresh`, reintenta una vez y cierra la sesión si falla.

### Dos vías de mutación
1. **Server actions** en `src/app/actions/actionForm*.ts` (`'use server'`, firma estilo `useActionState` `(prevState, formData) => IForm*`, validación con zod, devuelven `{ success, errors, fields }`). Las usan los formularios de login, registro, perfil, contraseña y correo.
2. **Route handlers** en `src/app/api/**/route.tsx` (auth, user, pack, buy-pack, like-pack, favorite-pack), que el cliente invoca a través de la instancia de axios. Los tipos privados de cada ruta van en una carpeta `_types/` contigua.

Ambas vías usan los mismos repositorios y helpers de `utils/auth`.

### Acceso a las páginas de un pack
Cada `page` es gratis (`page_type` 1), de registrados (3) o de pago (2); los ids están en `src/app/utils/page-access.ts`. `repositoryPage.findPagesPack(code, size, user_id?)` es el único punto que decide qué páginas ve el usuario: todas si hay una fila en `buy_pack`; si no, un anónimo ve solo las gratis y un usuario logueado las gratis y las de registrados (`pageTypesWithoutPurchase`). No hay packs "gratuitos para todos" (las tablas `pack_type`/`type` se eliminaron en `2026-11-25_drop_pack_type.sql`): el modo de un pack sale solo de los tipos de sus páginas. Un pack con páginas y ninguna "De pago" es "gratis para registrados" (`free_for_registered`, `repositoryPage.isFreeForRegistered`): en lugar de "Comprar" muestra "Gratis para registrados", `/buy/<code>` redirige al pack y las APIs de pago responden 409. Los números de página pueden tener saltos, así que el visor navega por posición y no sumando al número. Hay dos versiones de cada imagen: el bucket público (`NEXT_PUBLIC_PACKS_URL_S3`) guarda solo las páginas gratis, **censuradas**, y el bucket privado (`AWS_BUCKET_PACKS_PRIVATE`) guarda todas, **sin censura**, servidas con URL firmada que caduca (`src/app/utils/pack-images.ts`, flag `censored`). Solo un anónimo viendo una página gratis (y las portadas/miniaturas de listados y admin) recibe la versión censurada; un logueado o comprador recibe siempre la del privado. markwater-kyaaa sube cada versión en una ejecución distinta (`AWS_BUCKET_TARGET`). Nunca armes a mano la URL de una imagen de pack: usa `page.url` / `portada.url`. Si `AWS_BUCKET_PACKS_PRIVATE` está vacía todo sale por la URL pública (útil antes de mover los archivos con `scripts/move-paid-pages.mjs`). Los cambios de esquema van como scripts en `data-base/migrations/`.

La descarga del pack (`GET /api/pack/download?code=`) no arma nada: `repositoryPage.findDownloadLevel` aplica las mismas reglas de acceso y `packZipUrl` devuelve una URL firmada de 10 min a un ZIP pregenerado por markwater-kyaaa (`USE_MODE=ZIP`) en el bucket privado: `<code>/zip/full.zip` (comprado) o `<code>/zip/registered.zip` (logueado sin compra). Si el ZIP no existe responde 404. Los nombres de nivel (`ZIP_LEVEL` en `page-access.ts`) son contrato con markwater-kyaaa.

### Cupones
Códigos canjeables por un pack concreto, de un solo uso y con caducidad (pensados para ventas en Ko-fi enviadas a mano). Se generan en `/admin/coupon` (tabla `coupon`) y el usuario los canjea en `/redeem` (ruta protegida; `?code=` rellena el campo). `repositoryCoupon.redeem` marca el cupón y crea la fila de `buy_pack` con `method_buy_id = METHOD_BUY.COUPON` (2) y `price` 0, así que el acceso, la descarga y "Mis compras" funcionan como con una compra de PayPal. Si el usuario ya tiene el pack, el cupón no se gasta. El formato del código está en `src/app/utils/coupon-code.ts` (se guarda sin prefijo ni guiones, se muestra como `KYA-XXXX-XXXX-XXXX`).

### Correos de compra
Tras capturar un pago (`/api/buy-pack/order-capture`) o canjear un cupón (`/api/coupon/redeem`) se envía al comprador una confirmación y, si está definida la variable de servidor `SALES_EMAIL`, un aviso de venta (`src/app/utils/purchase-mails.ts`, sin await). El correo muestra el importe bruto (`capture.amount`). En `buy_pack`, `price` es el neto (tras la comisión de PayPal), `gross` lo que pagó el comprador, `fee` la comisión y `currency` la moneda; en los cupones `price`, `gross` y `fee` son 0. `order-capture` responde `success: false` si PayPal no devuelve una captura.

### Pagos con cripto (NOWPayments)
Segundo botón en `/buy/<code>` (`crypto-button.tsx`). Usa la página de pago alojada (*invoice*) y, a diferencia de PayPal, se confirma de forma asíncrona:
1. `POST /api/buy-pack/nowpayments-invoice` crea una fila en `payment_order` (usuario, pack, precio de la BD) y el invoice con `order_id = payment_order_id`; el navegador va a `invoice_url`.
2. NOWPayments llama al webhook público `POST /api/buy-pack/nowpayments-ipn`, que verifica `x-nowpayments-sig` (HMAC-SHA512 del JSON con claves ordenadas, `src/app/utils/nowpayments.ts`), guarda el estado y, con `finished` y si el importe/moneda coinciden con la orden, crea la fila de `buy_pack` (`method_buy_id = METHOD_BUY.NOWPAYMENTS` = 3) y envía los correos. Es idempotente (`repositoryPaymentOrder.complete`, en transacción). `partially_paid` también da el pack si lo pagado sobre el precio (`actually_paid_at_fiat / price_amount`; si falta, `actually_paid / pay_amount`, que es más estricto porque `pay_amount` incluye las comisiones de red de NOWPayments) llega a `NOWPAYMENTS_PARTIAL_TOLERANCE` (%, por defecto 95; el bruto guardado es la parte proporcional); por debajo no lo da y queda en el log (`PAGO PARCIAL`) para resolverlo a mano. Los invoices se crean **sin** `is_fixed_rate`: el tipo fijo sube el mínimo de NOWPayments a ~7 USD en cualquier red. Los mínimos dependen también de la billetera de retiro (USDT TRC20 ~10 USD; USDT BSC céntimos); se consultan con `GET /v1/min-amount`.
3. La vuelta (`/buy/<code>/crypto?order=<id>`) consulta `GET /api/buy-pack/nowpayments-status` cada 10 s.

`/admin/crypto` lista los `payment_order` (por defecto los parciales sin entregar; también sin entregar, entregados y todos) con lo recibido según el último IPN, y permite entregar el pack a mano (`POST /api/admin/payment-order`): usa la misma `repositoryPaymentOrder.complete`, guarda como bruto lo recibido en fiat (sin pasar del precio) y envía los correos. Solo se ofrece si llegó algún aviso (`payment_id`). Las devoluciones se hacen fuera (panel de NOWPayments o retiro desde el exchange) y se registran con "Marcar como devuelto" (`action: 'refund'`): `status = 'refunded'`, `refund_txid`, `refund_note` y `refunded_at` (migración `2026-11-23_payment_order_refund.sql`). Una orden con `refunded_at` no se completa nunca: el webhook ignora sus avisos y deja `AVISO SOBRE ORDEN DEVUELTA` en el log.

En `buy_pack` de NOWPayments (`saleAmounts` en `utils/nowpayments.ts`): `gross` = lo que envió el comprador en USD (`paidUsd`: `actually_paid_at_fiat`, o `actually_paid` si pagó en USDT/USDC, porque en los IPN `finished` NOWPayments manda `actually_paid_at_fiat = 0`), `price` (neto) = `outcome_amount` (lo que llega a la billetera de retiro) y `fee` = la diferencia, solo si se cobra en USDT/USDC; con otra moneda de cobro, neto = bruto y `fee` NULL. Las ventas anteriores se recalculan con `data-base/migrations/2026-11-22_buy_pack_nowpayments_neto.sql`. Variables de servidor: `NOWPAYMENTS_API_URL` (`https://api.nowpayments.io`), `NOWPAYMENTS_API_KEY`, `NOWPAYMENTS_IPN_SECRET`; las URLs de vuelta y del webhook salen de `URL_BASE`. Si Cloudflare tiene Bot Fight Mode/WAF, el webhook necesita una excepción. Esquema en `data-base/migrations/2026-11-21_nowpayments.sql`.

### Ventas (`/admin/sales`)
Resumen (ventas, bruto, comisión, neto, cupones), packs más vendidos y tabla paginada de `buy_pack`, filtrados por rango de fechas (por defecto el mes en curso; `?all=1` sin límite), pack y método. `GET /api/sales/export` descarga el CSV con los mismos filtros. El filtro se interpreta en `src/app/utils/sales-filter.ts` (fechas en hora del servidor) y las consultas están en `repositorySales`. Las ventas anteriores a la migración `2026-11-20_buy_pack_gross_fee.sql` se rellenaron desde el JSON de PayPal; si alguna quedó con `gross` NULL, se muestra el neto como bruto.

### Tickets de soporte
Los usuarios reportan problemas en `/support` (público; `?category=` y `?pack=` prellenan el formulario desde los enlaces "Reportar un problema" de `/pack/<code>`, "Mis compras" y `/redeem`) y los siguen en `/my-tickets` (protegida) y `/support/<code>`. Sin sesión solo se admite la categoría `cuenta` ("No puedo entrar a mi cuenta"), con email de contacto. Cada ticket tiene un `access_token` que va en los enlaces de los correos (`/support/<code>?t=…`): es el único acceso de un ticket anónimo (`src/app/utils/ticket-access.ts`). El admin responde y cambia el estado en `/admin/ticket`; responder pasa el ticket a "esperando usuario" y si el usuario contesta uno en espera o resuelto se reabre (`repositoryTicket.addMessage`). Categorías y estados son texto validado contra las listas de `src/app/types/ticket.types.ts`. Los correos (`src/app/utils/ticket-mails.ts`) no bloquean la respuesta y avisan al staff en `SUPPORT_EMAIL` (variable de servidor; vacía = sin aviso). Esquema en `data-base/migrations/2026-11-19_ticket.sql`.

### Publicar en Discord (`/admin/discord`)
El admin publica en canales de Discord mediante **webhooks** (sin bot): `POST /api/admin/discord` (multipart) → `src/app/utils/discord.ts`. La página tiene dos modos (`?mode=`, `DiscordMode` en `types/discord.types.ts`), y la API valida el modo, el canal y el estado del pack en cada petición:
- **Sugerencias** (`survey`, por defecto): solo packs en **borrador** (`STATE_PACK.DRAFT`, los que entran a votación) y solo en el canal de surveys (`discordSurveysChannel`: el nombre exacto de `DISCORD_SURVEYS_CHANNEL` o, si no está definida, el primer canal cuyo nombre contiene "survey"; los nombres pueden llevar emojis, p. ej. `│📋│surveys`).
- **Publicar pack** (`publish`): solo packs **publicados** (`STATE_PACK.PUBLISHED`) y en cualquier otro canal.

Al elegir el pack, `GET /api/admin/discord/pack?mode=&pack_id=` devuelve la plantilla del mensaje (`packDiscordTemplate`: encabezado según el modo, nombre, descripción, serie, personaje, etiquetas y enlace `URL_BASE/pack/<code>`; las líneas vacías se omiten) y sus pósters activos (`pack_platform`, los mismos que muestra `/participate`). El formulario rellena el mensaje con la plantilla solo si está vacío o sin editar. Los pósters elegidos se leen del bucket static en el servidor (`getStaticObject`) y se adjuntan antes de las imágenes subidas a mano; en total, hasta 10 por mensaje (JPG/PNG/WEBP/GIF en las subidas). Opcionalmente se añade una tarjeta (embed) del pack con la imagen OG censurada de `findPackMeta`, que el WAF deja pasar por `/og/`. Los canales salen de la variable de servidor `DISCORD_WEBHOOKS` (`nombre=URL;otro=URL`; una URL sin nombre se ignora); al cliente solo llega el nombre, la URL del webhook es secreta. `DISCORD_MAX_FILE_MB` (por defecto 10) es el límite por imagen, según el nivel de boost del servidor. Por defecto `allowed_mentions` no notifica a nadie; la casilla del formulario habilita @everyone/@here. No adjuntes páginas sin censura: los adjuntos quedan en el CDN de Discord.

### Carpetas locales por funcionalidad
Dentro de `src/app/[locale]/<ruta>/`, las carpetas con prefijo de guion bajo `_components`, `_service`, `_types` y `_hooks` son privadas de esa ruta (no son enrutables). La UI transversal vive en `src/app/layout/components/` y `src/app/components/`.

### Botones
Todos los botones usan `btn-primary` (texto/icono + texto) o `btn-primary-icon` (solo icono, cuadrado de 44px; `rounded-full` para redondo), definidos en `src/app/globals.css`: 44px de alto mínimo, texto `text-sm` en negrita y contenido centrado. En cada uso añade solo layout (`w-full`, `flex`…) o color (`text-red-500` para acciones peligrosas), no tamaños, paddings ni fuentes.

### Otras utilidades (`src/app/utils/`)
`s3-client.ts` (cliente S3 único; el proveedor sale solo del entorno — ojo: la variable se escribe `AWS_ENPOINT`; en R2 `AWS_REGION=auto`), `uploadS3.ts` + `sharp.ts` (procesamiento y subida de imágenes), `mail.ts` + `template-mails/` (plantillas HTML de nodemailer; el SMTP sale de las variables de servidor `SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/`SMTP_PASSWORD` y el remitente de `MAIL_FROM`; nunca escribas credenciales en el código), `logger.ts` (archivos rotativos diarios de winston en `PATH_LOGS`), `jwt.ts`. Las imágenes de S3 se sirven con `next/image` (casi siempre `unoptimized`). Los buckets `public` y `static` se sirven por `public.kyaaa.net` y `static.kyaaa.net` (Custom Domains de R2); `private` **no debe tener dominio público**: solo se accede con URL firmada. `scripts/migrate-to-r2.sh` copia los buckets de Contabo a R2 con rclone.

### Protección de imágenes contra hotlinking (Cloudflare WAF)
R2 **no implementa bucket policies** (`GetBucketPolicy`/`PutBucketPolicy` responden `NotImplemented`), así que las policies por `aws:Referer` de la etapa en Contabo se eliminaron. La restricción vive ahora fuera del código, en una *Custom rule* del WAF de la zona `kyaaa.net` (Security → WAF → Custom rules, acción **Block**):

```
(http.host in {"public.kyaaa.net" "static.kyaaa.net"}
 and not http.request.uri.path contains "/og/"
 and not starts_with(http.request.uri.path, "/system/")
 and http.referer ne ""
 and not starts_with(http.referer, "https://kyaaa.net")
 and not starts_with(http.referer, "https://www.kyaaa.net")
 and not starts_with(http.referer, "https://ia.kyaaa.net")
 and not starts_with(http.referer, "https://ia-kyaaa-net.caprover.stivenlovera.dev")
 and not starts_with(http.referer, "http://localhost:3000")
 and not starts_with(http.referer, "http://192.168.1.135:3000"))
```

- Bloquea con 403 cuando otra web incrusta imágenes de `public` o `static`. Las peticiones **sin** Referer pasan (abrir la URL directa, apps, clientes de correo). El WAF actúa antes del caché, así que también bloquea los `HIT`.
- Excepciones: `*/og/*` (imágenes `og:image` para los rastreadores de redes sociales) y `static.kyaaa.net/system/*` (assets que se usan fuera del sitio, p. ej. el logo de los correos en `template-mails/email-layout.ts`, porque algunos webmails mandan su propio dominio como Referer).
- **Al añadir funcionalidades:** una imagen que se deba ver fuera de kyaaa.net (correos, embeds, OG, otro dominio o subdominio nuevo) va en `static` bajo `/system/` o necesita una excepción nueva en la regla; un dominio nuevo del sitio debe sumarse a la lista de Referers permitidos. Usa `starts_with` y no `contains` (con `contains "kyaaa.net"` bastaría `https://evil.com/?kyaaa.net`). No cambies la `Referrer-Policy` del sitio a `no-referrer`: las imágenes dejarían de llevar Referer (pasarían igual, pero la protección no serviría).
- El acceso por `r2.dev` debe seguir **desactivado** en los buckets; si no, esa URL se salta el WAF.
- Comprobación rápida: `curl -s -o /dev/null -w "%{http_code}" -H "Referer: https://evil.com/" https://public.kyaaa.net/<code>/medium/001.avif` → 403; con `Referer: https://kyaaa.net/` → 200.
