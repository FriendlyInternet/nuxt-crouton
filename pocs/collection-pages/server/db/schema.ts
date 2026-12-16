// Database schema exports
// This file is auto-managed by crouton-generate

// Export auth schema from crouton-auth package (includes teamSettings, userProfile)
// Named, not `export *`: NuxtHub 0.10.8 writes a helper chunk for `export *` of a package
// the app depends on, and never copies it into node_modules/@nuxthub/db (#5101, #4081).
import * as auth from '@fyit/crouton-auth/server/database/schema/auth'

export const user = auth.user
export const userProfile = auth.userProfile
export const userProfileRelations = auth.userProfileRelations
export const session = auth.session
export const account = auth.account
export const verification = auth.verification
export const rateLimit = auth.rateLimit
export const organization = auth.organization
export const member = auth.member
export const invitation = auth.invitation
export const organizationRole = auth.organizationRole
export const passkey = auth.passkey
export const twoFactor = auth.twoFactor
export const jwks = auth.jwks
export const oauthClient = auth.oauthClient
export const oauthResource = auth.oauthResource
export const oauthClientResource = auth.oauthClientResource
export const oauthRefreshToken = auth.oauthRefreshToken
export const oauthAccessToken = auth.oauthAccessToken
export const oauthConsent = auth.oauthConsent
export const oauthClientAssertion = auth.oauthClientAssertion
export const subscription = auth.subscription
export const domain = auth.domain
export const scopedAccessToken = auth.scopedAccessToken
export const scopedAccessGrant = auth.scopedAccessGrant
export const authEmailLog = auth.authEmailLog
export const userRelations = auth.userRelations
export const sessionRelations = auth.sessionRelations
export const accountRelations = auth.accountRelations
export const organizationRelations = auth.organizationRelations
export const memberRelations = auth.memberRelations
export const invitationRelations = auth.invitationRelations
export const passkeyRelations = auth.passkeyRelations
export const twoFactorRelations = auth.twoFactorRelations
export const domainRelations = auth.domainRelations
export const scopedAccessTokenRelations = auth.scopedAccessTokenRelations
export const authEmailLogRelations = auth.authEmailLogRelations
export const teamSettings = auth.teamSettings
export const teamSettingsRelations = auth.teamSettingsRelations

export * from './translations-ui'
export { mainTopics } from '../../layers/main/collections/topics/server/database/schema'
export { mainArticles } from '../../layers/main/collections/articles/server/database/schema'
