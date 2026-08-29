import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { shortfallOf, useCategories, useCreateCategory, useReadiness } from "@/features/library";
import { CategoryEditor } from "@/widgets/category-editor";

// §8's readiness is answered per board size and player count. 4x3 for
// three players is the setup screen's own default (§G.5); the operator
// sees a real number either way, and nothing here refuses anything.
const DEFAULT_CELLS = 12;
const DEFAULT_PLAYERS = 3;

export function LibraryPage() {
  const categories = useCategories();
  const readiness = useReadiness(DEFAULT_CELLS, DEFAULT_PLAYERS);
  const create = useCreateCategory();
  const [picked, setPicked] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [isSecret, setIsSecret] = useState(false);
  // §D: the server's own `ready` never looks at `thin` — both pools can be
  // large enough while one category is running low, and `ready` alone
  // would hide it. Naming is driven by `shortfallOf`, not by `ready`.
  const missing = readiness.data ? shortfallOf(readiness.data) : [];
  // The badge above counts the thin themes; this is where it says which.
  // The list already prints every count next to every title, so marking
  // the ones under the threshold costs a colour and saves the operator
  // comparing sixteen numbers against a bar they have to remember.
  const thin = new Set(readiness.data?.thin.map((row) => row.id) ?? []);

  return (
    <div className="flex h-full min-h-0">
      <aside className="flex w-80 flex-col gap-4 overflow-auto border-white/10 border-r p-6">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-display text-2xl uppercase">Библиотека</h2>
          {/* The way back. The match list links here; nothing linked back,
              and the header's wordmark was not a link either. */}
          <Link to="/host" className="text-sm text-stage-muted underline">
            Партии
          </Link>
        </div>

        {readiness.data && (
          <p
            data-testid="readiness"
            data-ready={missing.length === 0}
            className="rounded-lg bg-white/5 p-3 text-sm text-stage-muted data-[ready=false]:text-amber-300"
          >
            {missing.length === 0
              ? `Тем достаточно: ${readiness.data.ordinary_available}`
              : `Не хватает: ${missing.join("; ")}`}
          </p>
        )}

        <ul className="flex flex-col gap-1">
          {categories.data?.map((category) => (
            <li key={category.id}>
              <button
                type="button"
                data-testid={`category-${category.id}`}
                data-secret={category.is_secret}
                onClick={() => setPicked(category.id)}
                className="flex w-full justify-between rounded px-2 py-1 text-left hover:bg-white/10 data-[secret=true]:italic"
              >
                <span className={category.is_active ? "" : "line-through opacity-50"}>
                  {category.title}
                </span>
                <span
                  data-testid={`count-${category.id}`}
                  data-thin={thin.has(category.id)}
                  className="text-stage-muted data-[thin=true]:text-amber-300"
                >
                  {category.active_image_count}
                </span>
              </button>
            </li>
          ))}
        </ul>

        <div className="mt-auto flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-sm text-stage-muted">
            Новая тема
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              className="rounded-lg bg-white/10 px-3 py-2 text-stage-ink"
            />
          </label>
          <label className="flex items-center gap-2 text-sm text-stage-muted">
            <input
              type="checkbox"
              checked={isSecret}
              onChange={(event) => setIsSecret(event.target.checked)}
            />
            Секретная
          </label>
          <button
            type="button"
            onClick={() => {
              void create.mutateAsync({ title, is_secret: isSecret });
              setTitle("");
              setIsSecret(false);
            }}
            className="rounded-lg bg-white/15 px-4 py-2"
          >
            Создать
          </button>
        </div>
      </aside>

      <div className="min-h-0 flex-1 overflow-auto">
        {picked === null ? (
          <p className="p-6 text-stage-muted">Выберите тему слева</p>
        ) : (
          <CategoryEditor categoryId={picked} />
        )}
      </div>
    </div>
  );
}
