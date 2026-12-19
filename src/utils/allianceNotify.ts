/**
 * Emails for the alliance directory, sent through Nightmail (src/utils/nightmail.ts) with the NIGHTMAIL_API_KEY secret.
 * - Alerts for new submissions and edit requests go to traveler@nomansskyrecipes.com, with replyTo set to the
 *   submitter's contact when it is an email address.
 * - Approval emails go to the submitter when they left an email address.
 * The old ntfy (https://ntfy.sh) path still runs if ALLIANCES_NTFY_TOPIC is set, but it is left unset: ntfy's anonymous
 * quota is per IP and Workers share egress IPs, so it answers 429.
 */
import { ALLIANCES_NTFY_TOPIC } from 'astro:env/server';
import { env, waitUntil } from 'cloudflare:workers';
import type { Alliance } from './alliances';
import { SITE_MAILBOX, emailFromContact, notificationFromName, sendNightmail } from './nightmail';

const SITE_URL = 'https://nomansskyrecipes.com';
const ADMIN_URL = `${SITE_URL}/alliances/admin/`;

export const allianceUrl = (slug: string): string => `${SITE_URL}/alliances/${slug}/`;

const sendAlert = async (
	subject: string,
	body: string,
	reviewUrl: string,
	contact: string,
	idempotencyKey: string,
	submitterName: string,
): Promise<void> => {
	try {
		const id = await sendNightmail({
			fromName: notificationFromName(submitterName, 'NMS Alliances'),
			to: SITE_MAILBOX,
			replyTo: emailFromContact(contact),
			subject,
			text: `${body}\n\nReview: ${reviewUrl}\n`,
			idempotencyKey,
		});
		// eslint-disable-next-line no-console -- one line per alert so a send can be confirmed in Workers Logs
		console.log('Alliance email alert sent', id);
	} catch (error) {
		console.error('Alliance email alert failed', error instanceof Error ? error.message : error);
	}
};

const sendNtfy = async (title: string, body: string, clickUrl: string): Promise<void> => {
	try {
		const response = await fetch(`https://ntfy.sh/${encodeURIComponent(ALLIANCES_NTFY_TOPIC ?? '')}`, {
			method: 'POST',
			headers: { Title: title, Click: clickUrl, Tags: 'rocket', 'Content-Type': 'text/plain; charset=utf-8' },
			body,
			signal: AbortSignal.timeout(20000),
		});
		if (!response.ok) console.error('Alliance notification failed', response.status, await response.text());
	} catch (error) {
		console.error('Alliance notification failed', error);
	}
};

/** Best effort and in the background after the response (waitUntil), so a slow or failing send never affects the request. */
const notify = async (
	subject: string,
	body: string,
	reviewUrl: string,
	contact: string,
	idempotencyKey: string,
	submitterName: string,
): Promise<void> => {
	if (env.NIGHTMAIL_API_KEY)
		waitUntil(sendAlert(subject, body, reviewUrl, contact, idempotencyKey, submitterName));
	else console.error('Alliance email alert skipped: NIGHTMAIL_API_KEY is not set');
	if (ALLIANCES_NTFY_TOPIC) waitUntil(sendNtfy(subject, body, reviewUrl));
};

export const notifyNewSubmission = (alliance: Alliance): Promise<void> =>
	notify(
		`[New alliance] ${alliance.name}`,
		[
			`${alliance.name}${alliance.tag ? ` [${alliance.tag}]` : ''}`,
			`${alliance.galaxy}${alliance.region ? ` · ${alliance.region}` : ''} · ${alliance.joinSystem}`,
			`Contact: ${alliance.contact || 'none given'}`,
		].join('\n'),
		ADMIN_URL,
		alliance.contact,
		`alliance-new-${alliance.id}-${alliance.createdAt.replace(/[^\\x21-\\x7e]/g, '')}`,
		alliance.name,
	);

export const notifyEditRequest = (
	allianceName: string,
	changedLabels: string[],
	requesterContact: string,
): Promise<void> =>
	notify(
		`[Alliance edit] ${allianceName}`,
		[
			changedLabels.length ? `Changes: ${changedLabels.join(', ')}` : 'Note only, no field changes',
			`Requested by: ${requesterContact || 'none given'}`,
		].join('\n'),
		`${ADMIN_URL}?view=edits`,
		requesterContact,
		`alliance-edit-${crypto.randomUUID()}`,
		allianceName,
	);

/**
 * Tells the submitter their listing or edit was approved, if they left an email address. Never throws: a failed
 * send is logged and the approval stands.
 */
export const sendApprovalEmail = async (
	kind: 'new' | 'edit',
	alliance: { id: number; slug: string; name: string },
	contact: string,
	/** Distinguishes repeat approvals of the same listing or edit (e.g. the approval time). */
	approvalKey: string,
): Promise<void> => {
	const to = emailFromContact(contact);
	if (!to) return;
	try {
		const id = await sendNightmail({
			to,
			replyTo: SITE_MAILBOX,
			subject: kind === 'new' ? 'Your alliance has been approved' : 'Your alliance edit has been approved',
			text:
				kind === 'new'
					? `Thanks for submitting ${alliance.name}! It's now listed in the No Man's Sky alliance directory:\n${allianceUrl(alliance.slug)}\n`
					: `Thanks for the update! Your changes to ${alliance.name} are now live:\n${allianceUrl(alliance.slug)}\n`,
			idempotencyKey: `alliance-approved-${kind}-${alliance.id}-${approvalKey}`.replace(/[^\x21-\x7e]/g, ''),
		});
		// eslint-disable-next-line no-console -- one line per approval email so a send can be confirmed in Workers Logs
		console.log('Alliance approval email sent', kind, id);
	} catch (error) {
		console.error('Alliance approval email failed', kind, error instanceof Error ? error.message : error);
	}
};
