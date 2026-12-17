import { defineIndicator, draw, input, ta } from "@invinite-org/chartlang-core";

// Zones are discovered live by the shared primitive. Lines/channels alone use
// supplied anchors. A generation selects geometry, never supplies its prices.
export default defineIndicator({
    name: "Chart Structure",
    apiVersion: 1,
    overlay: true,
    maxDrawings: { boxes: 1, labels: 0, lines: 2, polylines: 0, other: 0 },
    inputs: {
        shape: input.int(0, { title: "0 automatic zone, 1 trendline, 2 channel", min: 0, max: 2 }),
        generation: input.int(1, { title: "Selected zone generation", min: 1, max: 1000000000 }),
        lookback: input.int(252, { min: 16, max: 4096 }),
        leftBars: input.int(5, { min: 1, max: 64 }),
        rightBars: input.int(5, { min: 1, max: 64 }),
        atrLength: input.int(14, { min: 1, max: 256 }),
        mode: input.int(0, { title: "0 ATR, 1 percent", min: 0, max: 1 }),
        toleranceAtr: input.float(1, { min: 0.01, max: 10 }),
        tolerancePercent: input.float(0.5, { min: 0.001, max: 20 }),
        minWidthAtr: input.float(0.5, { min: 0.01, max: 10 }),
        minTouches: input.int(3, { min: 2, max: 16 }),
        touchSpacing: input.int(8, { min: 1, max: 512 }),
        minSpan: input.int(40, { min: 1, max: 4095 }),
        maxZones: input.int(6, { min: 1, max: 8 }),
        breakBufferAtr: input.float(0.05, { min: 0, max: 10 }),
        correctionBars: input.int(128, { min: 1, max: 512 }),
        aAgo: input.int(200, { title: "First swing point, bars back", min: 1, max: 400 }),
        aPrice: input.float(0, { title: "First swing point price" }),
        bAgo: input.int(100, { title: "Second swing point, bars back", min: 1, max: 400 }),
        bPrice: input.float(0, { title: "Second swing point price" }),
        offset: input.float(0, { title: "Channel width" }),
    },
    compute({ bar, inputs, draw, ta }) {
        const formation = { lookback: inputs.lookback, leftBars: inputs.leftBars,
            rightBars: inputs.rightBars, atrLength: inputs.atrLength,
            minWidthAtr: inputs.minWidthAtr, minTouches: inputs.minTouches,
            touchSpacing: inputs.touchSpacing, minSpan: inputs.minSpan,
            maxZones: inputs.maxZones, breakBufferAtr: inputs.breakBufferAtr,
            correctionBars: inputs.correctionBars };
        const sr = ta.supportResistanceZones(inputs.mode === 0
            ? { ...formation, mode: "atr", toleranceAtr: inputs.toleranceAtr }
            : { ...formation, mode: "percent", tolerancePercent: inputs.tolerancePercent });
        if (inputs.shape === 0) {
            const selected = sr.frame.zones.find(zone => zone.generation === inputs.generation)
                ?? sr.frame.events.find(event => event.zone.generation === inputs.generation)?.zone;
            const start = {
                time: selected?.confirmedAt ?? bar.time,
                price: selected?.upper ?? bar.close.current,
            };
            const end = {
                time: bar.time,
                price: selected?.lower ?? bar.close.current,
            };
            const rectangle = draw.rectangle(start, end,
                { fill: "#f2c94c", fillAlpha: 0.16 });
            if (selected === undefined) rectangle.remove();
        } else {
            draw.line(bar.point(-inputs.aAgo, inputs.aPrice), bar.point(-inputs.bAgo, inputs.bPrice),
                { color: "#f2c94c", lineWidth: 3, extendRight: true });
            if (inputs.shape === 2) {
                draw.line(bar.point(-inputs.aAgo, inputs.aPrice + inputs.offset),
                    bar.point(-inputs.bAgo, inputs.bPrice + inputs.offset),
                    { color: "#f2c94c", lineWidth: 2, lineStyle: "dashed", extendRight: true });
            }
        }
    },
});
