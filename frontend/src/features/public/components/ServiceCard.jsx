import React from "react";
export default function ServiceCard({ service }) {
  return (
    <article className="service-card">
      <img
        className="service-photo"
        src={service.photo}
        alt=""
        loading="lazy"
        decoding="async"
      />
      <div className="service-copy">
        <h2>{service.title}</h2>
        <p>{service.text}</p>
      </div>
    </article>
  );
}
