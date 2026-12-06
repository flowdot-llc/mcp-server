/**
 * Install the post-quantum API tunnel before anything else runs (Docs/POST_QUANTUM.md section 2b
 * row C): every request this process makes to the pinned FlowDot Hub, or to FLOWDOT_HUB_URL, is
 * sealed to the Hub's pinned key. Imported FIRST by src/index.ts.
 */
import { installHubTunnel } from '@flowdot.ai/pq/install';

installHubTunnel({ hubUrls: () => [process.env['FLOWDOT_HUB_URL']] });
