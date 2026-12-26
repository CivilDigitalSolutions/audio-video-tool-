import type { AppState } from '../app/store';
import { CONFIDENCE_NOTE, confidenceSummary, showConfidence } from '../lib/confidence';
import { Card } from './ui';

export function ConfidencePanel({ state }: { state: AppState }) {
  const tools = confidenceSummary(state);
  if (tools.length === 0) return null;
  const show = (value: number | null) => (value === null ? 'No score' : showConfidence(value));
  return (
    <Card title="Confidence">
      <p>{CONFIDENCE_NOTE}</p>
      <table className="scores">
        <thead>
          <tr>
            <th scope="col">Tool</th>
            <th scope="col">Average</th>
            <th scope="col">Lowest</th>
          </tr>
        </thead>
        <tbody>
          {tools.map(({ tool, found, average, lowest, toCheck }) => (
            <tr key={tool}>
              <th scope="row">
                {tool}
                <small>
                  {found}
                  {toCheck !== null && `, ${toCheck} to check first`}
                </small>
              </th>
              <td className="numbers">{show(average)}</td>
              <td className="numbers">{show(lowest)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
