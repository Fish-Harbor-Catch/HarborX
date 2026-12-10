import React from "react";
import { useLanguage } from "../../i18n.jsx";

export function CatchPhoto({ lot, className, upload }) {
  const { t } = useLanguage();
  const src = upload
    ? `data:${upload.mime_type};base64,${upload.data}`
    : lot.id && lot.photo_version
      ? `/api/lots/${lot.id}/photo?v=${lot.photo_version}`
      : null;

  return (
    src && (
      <img
        className={className}
        src={src}
        alt={t("catch_photo_label", "Catch photo")}
        loading="lazy"
        decoding="async"
      />
    )
  );
}
