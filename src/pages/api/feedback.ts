import type { APIRoute } from 'astro';

export const prerender = false;

// The form posts here, but /feedback/ handles the POST itself (see src/pages/feedback.astro). Rendering the
// feedback page from an endpoint with the Astro container drops the built CSS and points scripts at source paths,
// so the request is rewritten to the real page route instead. The browser URL stays /api/feedback/ on errors.
export const POST: APIRoute = ({ rewrite }) => rewrite('/feedback/');

export const ALL: APIRoute = () =>
	new Response('Method not allowed', { status: 405, headers: { 'Cache-Control': 'no-store', Allow: 'POST' } });
