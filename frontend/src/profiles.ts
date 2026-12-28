import { useCallback, useEffect, useState } from "react";
import { ApiError, api, type Person } from "./api";

const ACTIVE_KEY = "cubecam.activePerson";

function readActive(): number | null {
  try {
    const raw = localStorage.getItem(ACTIVE_KEY);
    if (!raw) return null;
    const id = Number(raw);
    return Number.isFinite(id) ? id : null;
  } catch {
    return null;
  }
}

function writeActive(id: number) {
  try {
    localStorage.setItem(ACTIVE_KEY, String(id));
  } catch {
    /* storage may be disabled */
  }
  window.dispatchEvent(new CustomEvent("cubecam-person", { detail: id }));
}

export type PeopleState = {
  people: Person[];
  activeId: number | null;
  active: Person | null;
  loading: boolean;
  error: string | null;
  select: (id: number) => void;
  add: (name: string) => Promise<Person>;
};

/** Profiles list with the active profile remembered across reloads (localStorage). */
export function usePeople(): PeopleState {
  const [people, setPeople] = useState<Person[]>([]);
  const [activeId, setActiveId] = useState<number | null>(readActive);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.people().then(
      ({ profiles }) => {
        if (cancelled) return;
        setPeople(profiles);
        setActiveId((current) => {
          if (current != null && profiles.some((p) => p.id === current)) return current;
          const fallback = profiles[0]?.id ?? null;
          if (fallback != null) {
            try {
              localStorage.setItem(ACTIVE_KEY, String(fallback));
            } catch {
              /* ignore */
            }
          }
          return fallback;
        });
        setError(null);
      },
      (e: ApiError) => {
        if (!cancelled) setError(e.errors?.join(" ") ?? String(e));
      },
    ).finally(() => {
      if (!cancelled) setLoading(false);
    });
    const onExternal = () => setActiveId(readActive());
    window.addEventListener("cubecam-person", onExternal);
    return () => {
      cancelled = true;
      window.removeEventListener("cubecam-person", onExternal);
    };
  }, []);

  const select = useCallback((id: number) => {
    setActiveId(id);
    writeActive(id);
  }, []);

  const add = useCallback(async (name: string) => {
    const person = await api.createPerson(name);
    setPeople((list) => [...list, person]);
    setActiveId(person.id);
    writeActive(person.id);
    return person;
  }, []);

  const active = people.find((p) => p.id === activeId) ?? null;
  return { people, activeId, active, loading, error, select, add };
}
