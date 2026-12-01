import React, { useMemo } from 'react';
import katex from 'katex';
import { splitInlineMath } from '../lib/pdfMath';

interface MathTextProps {
  text: string;
}

export const MathText: React.FC<MathTextProps> = ({ text }) => {
  const lines = useMemo(() => text.split(/\r?\n/), [text]);

  return (
    <>
      {lines.map((line, lineIdx) => {
        const segments = splitInlineMath(line);
        return (
          <React.Fragment key={lineIdx}>
            {lineIdx > 0 && <br />}
            {segments.map((seg, segIdx) => {
              if (seg.kind === 'text') {
                return <React.Fragment key={segIdx}>{seg.value}</React.Fragment>;
              }
              const html = katex.renderToString(seg.value, {
                displayMode: false,
                throwOnError: false,
                strict: false,
              });
              return (
                <span
                  key={segIdx}
                  className="inline-math"
                  dangerouslySetInnerHTML={{ __html: html }}
                />
              );
            })}
          </React.Fragment>
        );
      })}
    </>
  );
};
