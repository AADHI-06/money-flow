import type { Metadata } from "next";
import { Suspense } from "react";

import { ConfirmActionButton } from "@/components/accounts/confirm-action-button";
import { PageHeader } from "@/components/layout/page-header";
import { CategoryForm } from "@/components/transactions/category-form";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { can } from "@/lib/permissions/roles";
import { archiveCategoryAction } from "@/modules/transactions/actions";
import { loadPersonalLedgerContext } from "@/modules/transactions/context";
import type { CategoryView } from "@/modules/transactions/queries";

export const metadata: Metadata = { title: "Categories" };

export default function CategoriesPage() {
  return (
    <>
      <PageHeader
        title="Categories"
        description="Built-in categories are shared and can't be changed. Add your own for anything they don't cover."
        context="personal"
      />
      <Suspense fallback={<Skeleton className="h-96" />}>
        <CategoriesContent />
      </Suspense>
    </>
  );
}

async function CategoriesContent() {
  const ctx = await loadPersonalLedgerContext();
  const canManage = can(ctx.role, "workspace.update_settings", "personal");
  const active = ctx.categories.filter((c) => c.status === "active");

  return (
    <div className="flex flex-col gap-6">
      {canManage ? (
        <Card>
          <CardHeader>
            <CardTitle>Add a category</CardTitle>
            <CardDescription>
              Optionally place it inside an existing category.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CategoryForm
              parents={active.map((c) => ({
                id: c.id,
                name: c.name,
                kind: c.kind,
                parentId: c.parentId,
              }))}
            />
          </CardContent>
        </Card>
      ) : null}
      <div className="grid gap-6 md:grid-cols-2">
        <CategoryGroup
          title="Expense categories"
          categories={active.filter((c) => c.kind === "expense")}
          canManage={canManage}
        />
        <CategoryGroup
          title="Income categories"
          categories={active.filter((c) => c.kind === "income")}
          canManage={canManage}
        />
      </div>
    </div>
  );
}

function CategoryGroup({
  title,
  categories,
  canManage,
}: {
  title: string;
  categories: CategoryView[];
  canManage: boolean;
}) {
  const top = categories.filter((c) => c.parentId === null);
  return (
    <section aria-labelledby={`cat-${title.split(" ")[0]!.toLowerCase()}`}>
      <h2
        id={`cat-${title.split(" ")[0]!.toLowerCase()}`}
        className="mb-2 font-heading text-base font-semibold"
      >
        {title}
      </h2>
      <ul className="divide-y rounded-xl border bg-card">
        {top.map((parent) => (
          <li key={parent.id} className="px-4 py-2.5">
            <CategoryRow category={parent} canManage={canManage} />
            {categories
              .filter((c) => c.parentId === parent.id)
              .map((child) => (
                <div key={child.id} className="mt-1.5 pl-4">
                  <CategoryRow category={child} canManage={canManage} />
                </div>
              ))}
          </li>
        ))}
      </ul>
    </section>
  );
}

function CategoryRow({
  category,
  canManage,
}: {
  category: CategoryView;
  canManage: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm">{category.name}</span>
      {category.isSystem ? (
        <Badge variant="outline" className="text-muted-foreground">
          Built-in
        </Badge>
      ) : canManage ? (
        <ConfirmActionButton
          action={archiveCategoryAction}
          id={category.id}
          label="Archive"
          confirmLabel="Archive"
          description="Past entries keep it."
          itemName={category.name}
        />
      ) : null}
    </div>
  );
}
