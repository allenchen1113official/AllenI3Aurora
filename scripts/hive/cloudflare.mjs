/* Cloudflare Web Analytics（GraphQL Analytics API）唯讀用戶端：近 7 天與前 7 天的瀏覽量。
   權杖只需 Account Analytics：Read。瀏覽量是取樣推估值，不含機器人。 */
const API = "https://api.cloudflare.com/client/v4/graphql";
export const HOST = "allenchen1113official.github.io", BASE = "/AllenI3Aurora/";

const QUERY = `query ($account: string!, $cur: AccountRumPageloadEventsAdaptiveGroupsFilter_InputObject!, $prev: AccountRumPageloadEventsAdaptiveGroupsFilter_InputObject!) {
  viewer { accounts(filter: { accountTag: $account }) {
    current: rumPageloadEventsAdaptiveGroups(limit: 1, filter: $cur) { count sum { visits } }
    previous: rumPageloadEventsAdaptiveGroups(limit: 1, filter: $prev) { count sum { visits } }
    pages: rumPageloadEventsAdaptiveGroups(limit: 1000, filter: $cur, orderBy: [count_DESC]) { count dimensions { requestPath } }
  } }
}`;

const filter = ({ start, end }) => ({ datetime_geq: start, datetime_lt: end, requestHost: HOST, requestPath_like: BASE + "%", bot: 0 });

export async function readPageviews({ token, account, ranges, fetchImpl = fetch }) {
  const res = await fetchImpl(API, {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, signal: AbortSignal.timeout(30e3),
    body: JSON.stringify({ query: QUERY, variables: { account, cur: filter(ranges.current), prev: filter(ranges.previous) } }),
  });
  const j = await res.json().catch(() => null);
  const err = j && j.errors && j.errors[0];
  if (!res.ok || err || !j) throw new Error(`Cloudflare HTTP ${res.status}${err ? "：" + String(err.message).slice(0, 200) : ""}`);
  const a = j.data?.viewer?.accounts?.[0];
  if (!a) throw new Error("Cloudflare 找不到帳戶，請檢查 CLOUDFLARE_ACCOUNT_ID 與權杖權限");
  const total = (rows) => ({ views: rows[0]?.count || 0, visits: rows[0]?.sum?.visits || 0 });
  return { current: total(a.current), previous: total(a.previous), pages: a.pages.map((p) => ({ path: p.dimensions.requestPath, views: p.count })) };
}
