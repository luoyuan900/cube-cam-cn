import { useState } from "react";
import { ApiError } from "../api";
import type { PeopleState } from "../profiles";

/** Switch between people and create a new profile (name only). */
export function PersonPicker({ people }: { people: PeopleState }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await people.add(name);
      setName("");
      setAdding(false);
    } catch (e) {
      setErr((e as ApiError).errors?.join(" ") ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="person-bar">
      <label htmlFor="person-pick">当前人物</label>
      <select
        id="person-pick"
        value={people.activeId ?? ""}
        onChange={(e) => people.select(Number(e.target.value))}
        disabled={people.loading || people.people.length === 0}
      >
        {people.people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      {!adding ? (
        <button
          type="button"
          className="btn-quiet btn-small"
          onClick={() => {
            setAdding(true);
            setErr(null);
          }}
        >
          新建人物
        </button>
      ) : (
        <form className="person-add" onSubmit={submit}>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="人物名字"
            maxLength={30}
            autoFocus
            spellCheck={false}
            aria-label="新人物名字"
          />
          <button type="submit" className="btn btn-small" disabled={busy}>
            {busy ? "创建中…" : "创建"}
          </button>
          <button
            type="button"
            className="btn-quiet btn-small"
            onClick={() => {
              setAdding(false);
              setName("");
              setErr(null);
            }}
          >
            取消
          </button>
        </form>
      )}
      {(err || people.error) && (
        <span className="field-error" role="alert">
          {err ?? people.error}
        </span>
      )}
    </div>
  );
}
