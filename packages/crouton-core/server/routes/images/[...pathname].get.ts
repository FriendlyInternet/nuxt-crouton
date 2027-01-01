import { createError, defineEventHandler, type RequestEvent } from 'nuxt/server'
import { RASTER_IMAGE_TYPES, SVG_TYPE, SVG_SERVE_HEADERS } from '../../utils/upload-types'

// Edge caching for 1 year, immutable since filenames have random suffixes
const CACHE_HEADERS: Record<string, string> = {
  'Cache-Control': 'public, max-age=31536000, immutable',
  'CDN-Cache-Control': 'public, max-age=31536000, immutable',
  'X-Content-Type-Options': 'nosniff'
}

function setHeaders(event: RequestEvent, headers: Record<string, string>) {
  for (const [name, value] of Object.entries(headers)) event.res.headers.set(name, value)
}

/** The stored content type; a missing file is a 404. */
async function readContentType(pathname: string): Promise<string | undefined> {
  try {
    return (await blob.head(pathname)).contentType
  } catch (error: unknown) {
    const code = (error as { statusCode?: number, status?: number }).statusCode ?? (error as { status?: number }).status
    if (code === 404) throw createError({ status: 404, statusText: 'Not found' })
    throw error
  }
}

/** Only raster images render inline; svg gets sandbox headers; everything else (pdf, html...) downloads. */
function setServeHeaders(event: RequestEvent, contentType: string | undefined) {
  const baseType = contentType?.split(';')[0]!.trim().toLowerCase()
  if (baseType === SVG_TYPE) {
    setHeaders(event, SVG_SERVE_HEADERS)
  } else if (!baseType || !RASTER_IMAGE_TYPES.includes(baseType)) {
    event.res.headers.set('Content-Disposition', 'attachment')
  }
}

export default defineEventHandler(async (event) => {
  const { pathname } = event.context.params || {}
  if (!pathname) {
    throw createError({ status: 400, statusText: 'Pathname is required' })
  }

  setHeaders(event, CACHE_HEADERS)
  setServeHeaders(event, await readContentType(pathname))

  return blob.serve(event, pathname)
})
