"use client";

/* ==========================================================================
   Page: Monitoring — every channel, the air/soil tables and the full spec.
   ========================================================================== */

import { Tile } from "@/components/cards";
import { Badge, badgeTone } from "@/components/ui/badge";
import { Card, CardActions, CardHeader, CardTitle } from "@/components/ui/card";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PARAMS, STAGES, type Param } from "@/lib/config";
import { fmt, LVL_TXT } from "@/lib/format";
import { Icon } from "@/lib/icons";
import { fmtRange, specFor, type Level } from "@/lib/spec";
import { stageNow } from "@/lib/time";
import { useFarm } from "@/state/farm-provider";

export function MonitoringPage() {
  const { readings, live, settings } = useFarm();
  const stage = stageNow(settings.planting).id;

  const readingsTable = (group: Param["grp"]) => {
    const rows = PARAMS.filter((p) => p.grp === group).map((p) => {
      const status = live[p.k] ?? { lvl: "none" as Level, why: "" };
      return (
        <TR key={p.k}>
          <TD>
            <b>{p.label}</b>
          </TD>
          <TD className="num">
            {fmt(p.k, readings[p.k])} {p.unit}
          </TD>
          <TD className="num">{fmtRange(p.k, stage)}</TD>
          <TD>
            <Badge tone={badgeTone(status.lvl)}>{LVL_TXT[status.lvl]}</Badge>
          </TD>
          <TD className="small">{status.why}</TD>
        </TR>
      );
    });

    const rootRow =
      group === "soil" ? (
        (() => {
          const depth = Number(settings.rootDepth);
          const level: Level = depth < 10 ? "crit" : depth < 15 || depth > 30 ? "warn" : "good";
          return (
            <TR>
              <TD>
                <b>Root zone depth</b>
              </TD>
              <TD className="num">{depth} cm</TD>
              <TD>15–30 cm</TD>
              <TD>
                <Badge tone={badgeTone(level)}>{LVL_TXT[level]}</Badge>
              </TD>
              <TD className="small">
                {level === "crit"
                  ? "Root restriction: increase container depth"
                  : level === "warn"
                    ? "Outside optimal depth"
                    : "Within optimal range"}
              </TD>
            </TR>
          );
        })()
      ) : null;

    return (
      <Table className="min-w-[620px]">
        <THead>
          <TR>
            <TH>Parameter</TH>
            <TH>Reading</TH>
            <TH>Optimal (stage {stage || "–"})</TH>
            <TH>Status</TH>
            <TH>Reason</TH>
          </TR>
        </THead>
        <TBody>
          {rows}
          {rootRow}
        </TBody>
      </Table>
    );
  };

  const specMatrix = (
    <Table className="min-w-[760px]">
      <THead>
        <TR>
          <TH>Parameter</TH>
          {STAGES.map((s) => (
            <TH key={s.id}>
              {s.id}. {s.name}
              <br />
              <span className="tiny muted font-normal normal-case">
                Days {s.from}–{s.to}
              </span>
            </TH>
          ))}
        </TR>
      </THead>
      <TBody>
        {PARAMS.map((p) => (
          <TR key={p.k}>
            <TD>
              <b>{p.label}</b>
            </TD>
            {STAGES.map((s) => {
              const spec = specFor(p.k, s.id);
              return (
                <TD key={s.id} className={s.id === stage ? "small num bg-sprout" : "small num"}>
                  {spec ? (
                    <>
                      {fmtRange(p.k, s.id)}
                      {spec.c.length ? (
                        <>
                          <br />
                          <span className="tiny text-crit">{spec.c.map((c) => c[0] + " " + c[1]).join(", ")}</span>
                        </>
                      ) : null}
                      {spec.fluct ? (
                        <>
                          <br />
                          <span className="tiny text-crit">swing &gt; {spec.fluct}%</span>
                        </>
                      ) : null}
                    </>
                  ) : (
                    <span className="muted">Not in spec</span>
                  )}
                </TD>
              );
            })}
          </TR>
        ))}
      </TBody>
    </Table>
  );

  return (
    <>
      <div className="tiles">
        {PARAMS.map((p) => (
          <Tile key={p.k} channel={p.k} />
        ))}
      </div>
      <Tabs defaultValue="air">
        <TabsList aria-label="Monitoring sections">
          <TabsTrigger value="air">
            <Icon name="cloud" size={16} /> Air &amp; climate
          </TabsTrigger>
          <TabsTrigger value="soil">
            <Icon name="sprout" size={16} /> Soil &amp; root zone
          </TabsTrigger>
          <TabsTrigger value="spec">
            <Icon name="cal" size={16} /> Spec by stage
          </TabsTrigger>
        </TabsList>
        <TabsContent value="air">
          <Card>
            <CardHeader>
              <CardTitle>
                <Icon name="cloud" size={18} /> Air and climate
              </CardTitle>
            </CardHeader>
            {readingsTable("air")}
          </Card>
        </TabsContent>
        <TabsContent value="soil">
          <Card>
            <CardHeader>
              <CardTitle>
                <Icon name="sprout" size={18} /> Soil and root zone
              </CardTitle>
            </CardHeader>
            {readingsTable("soil")}
          </Card>
        </TabsContent>
        <TabsContent value="spec">
          <Card>
            <CardHeader>
              <CardTitle>
                <Icon name="cal" size={18} /> Kinigi spec by stage
              </CardTitle>
              <CardActions className="tiny muted">
                Optimal range, then critical limits. Current stage highlighted.
              </CardActions>
            </CardHeader>
            {specMatrix}
          </Card>
        </TabsContent>
      </Tabs>
    </>
  );
}
