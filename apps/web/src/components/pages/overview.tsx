"use client";

/* ==========================================================================
   Page: Overview — crop cycle, headline readings, trend, AI and camera.
   ========================================================================== */

import type { SensorChannel } from "@agri/contracts";

import {
  ActiveActs,
  AiCard,
  AlertRows,
  CamCard,
  CycleCard,
  HealthCard,
  ReadingsBand,
  TrendCard,
} from "@/components/cards";
import { Card, CardActions, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Icon } from "@/lib/icons";
import { useFarm } from "@/state/farm-provider";

const HEADLINE: SensorChannel[] = ["airTemp", "rh", "co2", "soilTemp", "moist", "ph", "ec", "soilO2"];

export function OverviewPage() {
  const { alerts } = useFarm();

  return (
    <>
      <CycleCard />
      <ReadingsBand channels={HEADLINE} />
      <div className="grid g-main">
        <TrendCard />
        <Card>
          <CardHeader>
            <CardTitle>
              <Icon name="bell" size={18} /> Recent alerts
            </CardTitle>
            <CardActions>
              <Button asChild variant="ghost" size="sm">
                <a href="/alerts">View all</a>
              </Button>
            </CardActions>
          </CardHeader>
          <AlertRows list={alerts} max={4} />
        </Card>
      </div>
      <AiCard />
      <div className="grid g-main">
        <CamCard compact />
        <div className="grid" style={{ alignContent: "start" }}>
          <ActiveActs />
          <HealthCard />
        </div>
      </div>
    </>
  );
}
