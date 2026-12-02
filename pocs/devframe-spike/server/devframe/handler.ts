import { defineEventHandler, toWebRequest, createError } from 'h3'
import { state } from './state'
import { DEVFRAME_BASE, panelRequest } from './paths'

export default defineEventHandler(async (event) => {
  if (!state.instance) throw createError({ statusCode: 503, statusMessage: `devframe not ready (${DEVFRAME_BASE})` })
  return state.instance.handler(panelRequest(toWebRequest(event)))
})
