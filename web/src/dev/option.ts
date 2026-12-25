/** In development, ?opcion=B compares the options of the design decision being taken. */
export const OPTION = import.meta.env.DEV ? new URLSearchParams(location.search).get("opcion") : null;
