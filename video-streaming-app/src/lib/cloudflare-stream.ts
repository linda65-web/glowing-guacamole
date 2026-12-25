import "server-only";

export async function setStreamRequiresSignedUrls(
  assetId: string,
  requireSignedURLs: boolean,
) {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = process.env.CLOUDFLARE_API_TOKEN;
  if (!accountId || !apiToken) {
    throw new Error("Cloudflare Stream API is not configured.");
  }

  let response: Response;
  try {
    response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/stream/${encodeURIComponent(assetId)}`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ requireSignedURLs }),
        cache: "no-store",
      },
    );
  } catch (error) {
    console.error("Could not configure Cloudflare Stream asset.", error);
    throw new Error("Could not configure the video asset.");
  }

  if (!response.ok) {
    console.error(
      "Cloudflare Stream asset configuration returned an error.",
      response.status,
    );
    throw new Error("Could not configure the video asset.");
  }

  let result: { success?: boolean };
  try {
    result = (await response.json()) as typeof result;
  } catch {
    console.error("Cloudflare Stream asset configuration response was invalid.");
    throw new Error("Could not configure the video asset.");
  }
  if (!result.success) {
    console.error("Cloudflare Stream asset configuration was rejected.");
    throw new Error("Could not configure the video asset.");
  }
}
