"use client";

/* ==========================================================================
   Page: Stock — inventory, minimum levels and adjustments.
   ========================================================================== */

import { useRef, useState } from "react";
import { Hash, Package, Scale, Tag } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardActions, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { Icon } from "@/lib/icons";
import { toast } from "@/lib/toast";
import { useFarm } from "@/state/farm-provider";

/** Stock categories, in the order the form has always offered them. */
const CATEGORIES = ["Seed", "Fertiliser", "Crop protection", "pH correction", "Equipment"] as const;

export function StockPage() {
  const { stock, addStock, adjustStock, removeStock } = useFarm();
  const formRef = useRef<HTMLFormElement>(null);
  const [cat, setCat] = useState<string>("Seed");
  const lowCount = stock.filter((i) => i.qty < i.min).length;

  const submit = () => {
    const form = formRef.current;
    if (!form) return;
    const fields = form.elements;
    const nameInput = fields.namedItem("name") as HTMLInputElement | null;
    const name = nameInput?.value.trim() ?? "";
    if (!name) {
      nameInput?.focus();
      return;
    }
    const data = new FormData(form);
    void addStock({
      name,
      cat,
      unit: String(data.get("unit") ?? "").trim() || "unit",
      qty: Number(data.get("qty") ?? 0) || 0,
      min: Number(data.get("min") ?? 0) || 0,
    })
      .then(() => {
        form.reset();
        setCat("Seed");
        toast("Item added");
      })
      .catch((error: unknown) => toast(error instanceof Error ? error.message : "Could not add item"));
  };

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>
            <Icon name="box" size={18} /> Inventory
          </CardTitle>
          <CardActions className="tiny muted">{lowCount} item(s) below minimum</CardActions>
        </CardHeader>
        <Table>
          <THead>
            <TR>
              <TH>Item</TH>
              <TH>Category</TH>
              <TH>Quantity</TH>
              <TH>Minimum</TH>
              <TH>Status</TH>
              <TH>Adjust</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {stock.map((i) => {
              const low = i.qty < i.min;
              return (
                <TR key={i.id}>
                  <TD>
                    <b>{i.name}</b>
                  </TD>
                  <TD className="small">{i.cat}</TD>
                  <TD className="num">
                    {i.qty} {i.unit}
                  </TD>
                  <TD className="num">
                    {i.min} {i.unit}
                  </TD>
                  <TD>
                    <Badge tone={low ? "warn" : "good"}>{low ? "Low" : "OK"}</Badge>
                  </TD>
                  <TD className="whitespace-nowrap">
                    <div className="flex gap-1.5">
                      <Button
                        size="sm"
                        type="button"
                        data-adj={`${i.id}:-1`}
                        aria-label={`Use 1 ${i.unit}`}
                        onClick={() => void adjustStock(i.id, -1)}
                      >
                        <Icon name="minus" size={14} />
                      </Button>
                      <Button
                        size="sm"
                        type="button"
                        data-adj={`${i.id}:1`}
                        aria-label={`Add 1 ${i.unit}`}
                        onClick={() => void adjustStock(i.id, 1)}
                      >
                        <Icon name="plus" size={14} />
                      </Button>
                      <Button size="sm" type="button" data-adj={`${i.id}:10`} onClick={() => void adjustStock(i.id, 10)}>
                        +10
                      </Button>
                    </div>
                  </TD>
                  <TD>
                    <ConfirmAction
                      label="Remove"
                      title={`Remove ${i.name}?`}
                      description={`${i.qty} ${i.unit} in stock will be deleted from the inventory list.`}
                      onConfirm={() => removeStock(i.id)}
                    />
                  </TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Add item</CardTitle>
        </CardHeader>
        <form
          id="stockForm"
          className="grid g-3"
          ref={formRef}
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <label className="f">
            Name <Input name="name" required icon={Package} placeholder="e.g. Urea 46-0-0" />
          </label>
          <label className="f">
            Category{" "}
            <Select value={cat} onValueChange={setCat}>
              <SelectTrigger aria-label="Category" icon={Tag}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CATEGORIES.map((option) => (
                  <SelectItem key={option} value={option}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label className="f">
            Unit <Input name="unit" icon={Scale} placeholder="e.g. kg" defaultValue="kg" />
          </label>
          <label className="f">
            Quantity <Input name="qty" icon={Hash} placeholder="e.g. 10" type="number" min="0" step="any" defaultValue="0" />
          </label>
          <label className="f">
            Minimum <Input name="min" icon={Hash} placeholder="e.g. 2" type="number" min="0" step="any" defaultValue="0" />
          </label>
          <div className="flex items-end">
            <Button variant="primary" id="addStock" type="button" onClick={submit}>
              <Icon name="plus" size={16} /> Add item
            </Button>
          </div>
        </form>
      </Card>
    </>
  );
}
