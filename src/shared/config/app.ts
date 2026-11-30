/**
 * YBank is free software under AGPL-3.0-or-later (see LICENSE). Section 13 requires offering the
 * source code to everyone who uses the app over the network, so this link is visible on the
 * landing page, the desktop footer and the mobile menu. Do not remove it in a redesign
 * (AGENTS.md §8).
 */
export const SOURCE_CODE_URL = 'https://github.com/Yarbisbeme/ybank-v2'
export const SOURCE_CODE_LABEL = 'Código fuente'
export const LICENSE_LABEL = 'AGPL-3.0'

/**
 * Domain of the per-user forwarding address (`<alias>@…`, doc 06 §3.2). One domain for every
 * environment: Cloudflare's catch-all routes it to the environment being tested.
 */
export const INGESTION_EMAIL_DOMAIN = 'ybankapp.com'
