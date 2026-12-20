// TrackName can be a venue or a configuration-specific title. Treat it as
// a venue when ambiguous. Never resolve a supplied unknown layout by length.
function norm(value) {
  return typeof value === "string"
    ? value
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "")
    : "";
}

export function matchLayout(tracks, metadata = {}) {
  const venue = metadata.track ?? metadata.TrackName;
  const config = metadata.layout ?? metadata.TrackLayout;
  const name = norm(venue);
  const title = norm(config);
  if ((venue && !name) || (config && !title)) return {};
  const has = (values, token) => token && values.some((v) => norm(v) === token);
  const venues = (t) => [t.name, t.id, ...t.aliases];
  const qualified = (t, l, token) =>
    venues(t).some((v) =>
      [l.name, ...l.aliases].some((a) => norm(v + a) === token),
    );
  const specific = (t, l, token) =>
    !has(venues(t), token) &&
    (has([l.id, l.lmu], token) || qualified(t, l, token));
  const candidates = tracks.filter((t) =>
    name
      ? has(venues(t), name) || t.layouts.some((l) => specific(t, l, name))
      : t.layouts.some(
          (l) => has([l.id, l.lmu], title) || qualified(t, l, title),
        ),
  );
  if (candidates.length !== 1) return {};
  const track = candidates[0];
  const exact = track.layouts.filter((l) => specific(track, l, name));
  const options = exact.length ? exact : track.layouts;
  const layouts = title
    ? options.filter((l) => {
        if (norm(l.id) === title) return true;
        if (has(venues(track), title) && track.layouts.length > 1)
          return title !== name && norm(l.lmu) === title;
        if (has([l.id, l.name, l.lmu, ...l.aliases], title)) return true;
        return qualified(track, l, title);
      })
    : options;
  return { track, layout: layouts.length === 1 ? layouts[0] : undefined };
}
