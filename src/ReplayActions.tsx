export function ReplayActions({ speed, onSpeed, isPlaying, canStep, pending, onToggle, onStep, onReset, onExit, stepLabel, exitLabel = "Exit replay" }: {
  speed: number; onSpeed: (speed: number) => void; isPlaying: boolean; canStep: boolean; pending: boolean;
  onToggle: () => void; onStep: () => void; onReset: () => void; onExit: () => void; stepLabel: string; exitLabel?: string;
}) {
  return <div className="replay-actions">
    <label className="replay-speed">Speed<select value={speed} onChange={(event) => onSpeed(Number(event.currentTarget.value))}>
      {[2, 6, 12].map(rate => <option key={rate} value={rate}>{rate} bars/s</option>)}
    </select></label>
    <button className="replay-button primary" type="button" disabled={!canStep || (!isPlaying && pending)} onClick={onToggle}>{isPlaying ? "Pause replay" : "Play replay"}</button>
    <button className="replay-button" type="button" disabled={!canStep || pending || isPlaying} onClick={onStep}>{stepLabel}</button>
    <button className="replay-button" type="button" onClick={onReset}>Reset replay</button>
    <button className="replay-button" type="button" onClick={onExit}>{exitLabel}</button>
  </div>;
}
