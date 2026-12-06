# Conflict & unrest

`/c/conflict`: armed conflict, political violence and unrest worldwide, placed
on a map. Two keyless upstreams, nightly.

| Source slug | Upstream | Licence | What |
| --- | --- | --- | --- |
| `ucdp-candidate` | UCDP Candidate Events (monthly CSV) | CC BY 4.0 | Hand-coded lethal events with both sides and best/low/high deaths. Reads the monthly file and the year-to-date file; a file already read is not read again. Lags about three weeks. |
| `ucdp-ged` | UCDP GED (yearly zip) | CC BY 4.0 | The reviewed yearly release that supersedes the candidates. Keeps the newest year (`sinceYear` widens it). |
| `gdelt-conflict` | GDELT 2.0 Events (15-minute exports) | free with citation | The last day of reported assaults, fights, mass violence and protests, each with its news link. No death counts. |

Every row carries `data.attribution` (the credit the licence asks for),
`data.source_url`, `data.lat`/`data.lon`, `data.country_code` (ISO 3166-1
alpha-2), `data.admin1`, `data.event_date`, `data.type` and `data.actors`.
UCDP rows add `data.fatalities` (`best`, `low`, `high`, per side, civilians);
for GDELT rows it is null.

**Not ACLED.** Its terms need a paid corporate licence and forbid redistributing
raw events or building competing APIs. Nothing here reads ACLED.

## Query by area

No new parameter: the shared geographic filters apply (see
`geographic-queries.md`), because rows carry `data.lat`/`data.lon`.

```http
GET /api/v1/items?collection=conflict&lat=48.5&long=35&radius=200&unit=km&sort=distance
GET /api/v1/items?collection=conflict&bbox=30,44,40,52&kind=violence
GET /api/v1/items?collection=conflict&tags=country:ua,fatal
```

## UCDP: API versus downloads

`ucdpapi.pcr.uu.se` answers 401 ("API token required", header
`x-ucdp-access-token`) for every version; a token is issued on request. The
downloads at `ucdp.uu.se/downloads/` are keyless, so both UCDP sources read
those. The page is read each night for the current file names, because the
version is in the name (`GEDEvent_v26_0_10.csv` for October 2026,
`GEDEvent_v26_01_26_09.csv` for January to September, `ged261-csv.zip` for the
reviewed 1989 to 2025 file).

## GDELT: what is kept

By EventRootCode, not QuadClass: QuadClass 4 includes root 15 (exhibit force
posture: troop movements and exercises), which is a threat and not an event;
root 14 (protest) is QuadClass 3 and is the unrest half.

- 14 protest, kind `unrest`; 18 assault, 19 fight, 20 mass violence, kind `violence`
- `NumSources >= 2`
- ActionGeo type 2 to 5 (a city or region) with coordinates; type 1 is a
  country centroid and is dropped
- `SQLDATE` within three days of `DATEADDED` (an old event retold is not news)
- a `SOURCEURL`; deduped by GlobalEventID

Files are read by name (`YYYYMMDDHHMMSS.export.CSV.zip`), oldest first, two
seconds apart; `masterfilelist.txt` is never fetched. The cursor is the last
slot read, so a missed night is caught up to a day back.

## Digital attacks are not here

Cyber attacks, hacks, DDoS and ransomware belong on ThreatCrush. CAMEO has no
cyber code, so no event row here is about one.
