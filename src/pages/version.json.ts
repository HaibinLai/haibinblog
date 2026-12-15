export function GET() {
  return Response.json({ version: import.meta.env.SITE_BUILD_TIME });
}
