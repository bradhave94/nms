import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { experimental_AstroContainer } from 'astro/container';
import FeedbackPage from '@components/FeedbackPage.astro';
import {
	THANK_YOU_URL,
	feedbackFromForm,
	looksAutomated,
	sendFeedbackEmail,
	validateFeedback,
	type FeedbackFieldErrors,
	type FeedbackValues,
} from '@utils/feedback';

export const prerender = false;

const noStore = { 'Cache-Control': 'no-store' };
const redirect = (location: string) => new Response(null, { status: 303, headers: { ...noStore, Location: location } });

/** Re-renders the feedback page with the visitor's input and an error, keeping what they typed. */
const renderError = async (
	request: Request,
	status: number,
	formError: string,
	values?: FeedbackValues,
	errors: FeedbackFieldErrors = {},
): Promise<Response> => {
	const container = await experimental_AstroContainer.create();
	const html = await container.renderToString(FeedbackPage, {
		props: { sent: false, values, errors, formError },
		request,
		partial: false,
	});
	return new Response(html, {
		status,
		headers: { ...noStore, 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex' },
	});
};

export const POST: APIRoute = async ({ request }) => {
	let form: FormData;
	try {
		form = await request.formData();
	} catch {
		return renderError(request, 400, 'We could not read your submission. Please try again.');
	}

	const values = feedbackFromForm(form);
	const errors = validateFeedback(values);
	if (Object.keys(errors).length > 0) {
		return renderError(request, 400, 'Some fields need fixing. Check the highlighted fields below.', values, errors);
	}

	if (looksAutomated(form)) {
		// Pretend it worked so automated submitters get no signal.
		return redirect(THANK_YOU_URL);
	}

	// Light per-IP limit (Cloudflare rate-limit binding). Fails open if the binding errors or is missing.
	const ip = request.headers.get('CF-Connecting-IP');
	if (env.FEEDBACK_RATE_LIMITER && ip) {
		try {
			const { success } = await env.FEEDBACK_RATE_LIMITER.limit({ key: ip });
			if (!success) {
				return renderError(request, 429, 'Too many messages from your connection. Please wait a minute and try again.', values);
			}
		} catch (error) {
			console.error('Feedback rate limit check failed', error instanceof Error ? error.message : error);
		}
	}

	try {
		await sendFeedbackEmail(values);
	} catch (error) {
		console.error('Feedback send failed', error instanceof Error ? error.message : error);
		return renderError(request, 502, 'We could not send your feedback right now. Please try again in a few minutes.', values);
	}
	return redirect(THANK_YOU_URL);
};

export const ALL: APIRoute = () =>
	new Response('Method not allowed', { status: 405, headers: { ...noStore, Allow: 'POST' } });
