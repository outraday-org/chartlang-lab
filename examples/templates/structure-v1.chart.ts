import { defineIndicator, draw, input } from "@invinite-org/chartlang-core";

// Draws one chart structure found by the scanner's pivot rules
// (src/chart-structure.ts): a zone, a trendline or a channel.
export default defineIndicator({
    name: "Chart Structure",
    apiVersion: 1,
    overlay: true,
    inputs: {
        shape: input.int(0, { title: "0 zone, 1 trendline, 2 channel", min: 0, max: 2 }),
        fromAgo: input.int(200, { title: "Zone starts this many bars back", min: 1, max: 400 }),
        top: input.float(0, { title: "Zone top" }),
        bottom: input.float(0, { title: "Zone bottom" }),
        aAgo: input.int(200, { title: "First swing point, bars back", min: 1, max: 400 }),
        aPrice: input.float(0, { title: "First swing point price" }),
        bAgo: input.int(100, { title: "Second swing point, bars back", min: 1, max: 400 }),
        bPrice: input.float(0, { title: "Second swing point price" }),
        offset: input.float(0, { title: "Channel width" }),
    },
    compute({ bar, inputs, draw }) {
        if (inputs.shape === 0) {
            // A zone: the band where price turned at least three times
            draw.rectangle(
                bar.point(-inputs.fromAgo, inputs.top),
                bar.point(0, inputs.bottom),
                { fill: "#f2c94c", fillAlpha: 0.16 },
            );
        } else {
            // A trendline through two swing points, extended to today
            const a = bar.point(-inputs.aAgo, inputs.aPrice);
            const b = bar.point(-inputs.bAgo, inputs.bPrice);
            draw.line(a, b, { color: "#f2c94c", lineWidth: 3, extendRight: true });
            if (inputs.shape === 2) {
                // The channel: the same slope through the opposite extremes
                draw.line(
                    bar.point(-inputs.aAgo, inputs.aPrice + inputs.offset),
                    bar.point(-inputs.bAgo, inputs.bPrice + inputs.offset),
                    { color: "#f2c94c", lineWidth: 2, lineStyle: "dashed", extendRight: true },
                );
            }
        }
    },
});
