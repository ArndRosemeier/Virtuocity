import type { WildcardRoll } from '@virtuocity/contract-wildcard';

/** Displays all brainstormed options of a wildcard roll, highlighting the picked option. */
export function WildcardOptionsView({ roll }: { roll: WildcardRoll }) {
  return (
    <div className="wildcard-options">
      <p className="wildcard-options__summary">
        Picked #{roll.chosen + 1} of {roll.options.length}
      </p>
      <ol className="wildcard-options__list">
        {roll.options.map((option, index) => {
          const chosen = index === roll.chosen;
          return (
            <li key={index} className="wildcard-options__item" data-chosen={chosen}>
              <div className="wildcard-options__head">
                <span className="wildcard-options__num">#{index + 1}</span>
                <strong className="wildcard-options__angle">{option.angle}</strong>
                {chosen && <span className="wildcard-options__badge">Picked</span>}
              </div>
              <p className="wildcard-options__reply">{option.reply}</p>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
