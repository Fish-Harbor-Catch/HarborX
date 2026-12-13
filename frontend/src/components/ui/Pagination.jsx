import React, { useState } from "react";
import { Button } from "./Button.jsx";
import { useLanguage } from "../../i18n.jsx";

export function usePagination(items, pageSize) {
  const [requested, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  const page = Math.min(requested, pages);
  const start = (page - 1) * pageSize;
  return { page, pages, setPage, rows: items.slice(start, start + pageSize) };
}

export function Pagination({ page, pages, setPage }) {
  const { t } = useLanguage();
  if (pages < 2) return null;
  return (
    <nav
      className="workspace-pagination"
      aria-label={t("pagination_label", "Results pages")}
    >
      <Button
        variant="secondary"
        disabled={page === 1}
        onClick={() => setPage(page - 1)}
      >
        {t("pagination_previous", "Previous")}
      </Button>
      <span role="status">
        {t("pagination_page", "Page {page} of {pages}", { page, pages })}
      </span>
      <Button
        variant="secondary"
        disabled={page === pages}
        onClick={() => setPage(page + 1)}
      >
        {t("pagination_next", "Next")}
      </Button>
    </nav>
  );
}
