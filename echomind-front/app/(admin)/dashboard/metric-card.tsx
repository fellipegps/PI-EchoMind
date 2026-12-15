import type { LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import styles from "./dashboard.module.css";

export function MetricCard({ label, value, icon: Icon, tone = "primary" }: {
  label: string;
  value: string;
  icon: LucideIcon;
  tone?: "primary" | "success" | "destructive";
}) {
  return (
    <Card className={styles.metric}>
      <CardContent className={styles.metricContent}>
        <div className={styles.metricTop}>
          <p className={styles.metricLabel}>{label}</p>
          <span className={styles.metricIcon} data-tone={tone}>
            <Icon aria-hidden="true" />
          </span>
        </div>
        <p className={styles.metricValue}>{value}</p>
      </CardContent>
    </Card>
  );
}
