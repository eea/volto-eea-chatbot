export function removeSearchParams(
  search: string | null | undefined,
  names: string[],
): string {
  const params = new URLSearchParams(
    typeof search === 'string' && search.startsWith('?')
      ? search.slice(1)
      : search || '',
  );

  names.forEach((name) => params.delete(name));

  const remaining = params.toString();
  return remaining ? `?${remaining}` : '';
}

export function urlWithoutParams(
  location: { pathname?: string; search?: string } | null | undefined,
  names: string[],
): string {
  return `${location?.pathname || ''}${removeSearchParams(
    location?.search,
    names,
  )}`;
}
