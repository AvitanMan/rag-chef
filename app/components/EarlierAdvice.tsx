"use client";

import { useId, useRef, useState } from "react";
import type { EarlierAdvice } from "../lib/cooking-advice";
import { ChefAnswerContent } from "./CookingTechniqueReferences";

export function EarlierAdviceDisclosure({ exchange }: { exchange: EarlierAdvice }) {
  const { step, question, reply } = exchange;
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  function close() {
    setOpen(false);
    button.current?.focus();
  }

  return <div className="earlier-advice" onKeyDown={event => {
    if (open && event.key === "Escape") {
      // Dismiss the disclosure without exiting the cooking dialog.
      event.preventDefault();
      close();
    }
  }}>
    <h3><button type="button" id={id} ref={button} aria-expanded={open} aria-controls={id + "-answer"}
      onClick={() => open ? close() : setOpen(true)}>
      Earlier advice · Step {step + 1}
    </button></h3>
    <section id={id + "-answer"} aria-labelledby={id} hidden={!open}>
      <p className="earlier-question"><strong>You asked</strong> <q>{question}</q></p>
      <ChefAnswerContent result={reply} />
      <h4>Source for step {step + 1}</h4>
      {reply.sourceFacts.map((fact, index) => <blockquote key={index}>{fact.fact}</blockquote>)}
      {reply.citations.map(citation => <a key={citation.recipeId} href={citation.sourceUrl} target="_blank" rel="noreferrer">
        {citation.sourceName} (original source)
      </a>)}
      <button type="button" className="text-button" onClick={close}>Close earlier advice</button>
    </section>
  </div>;
}
