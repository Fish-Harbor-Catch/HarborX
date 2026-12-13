import React from "react";
import { workflow } from "../data.js";
export default function Workflow() {
  return (
    <ol className="workflow" role="list">
      {workflow.map(([title, text], i) => (
        <li key={title}>
          <span className="step-number" aria-hidden="true">
            {i + 1}
          </span>
          <h2>{title}</h2>
          <p>{text}</p>
        </li>
      ))}
    </ol>
  );
}
