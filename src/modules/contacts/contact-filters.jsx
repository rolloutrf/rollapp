import { Button as ShadcnButton } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export const CONTACT_CATEGORY_LABELS = {
  Analytics: "Аналитика",
  "Business Development": "BizDev",
  CEO: "CEO",
  Coach: "Коучинг",
  Design: "Дизайн",
  Development: "Разработка",
  Editor: "Редактура",
  Founder: "Основатели",
  Government: "Госсектор",
  HR: "HR",
  Investor: "Инвестиции",
  Management: "Управление",
  Marketing: "Маркетинг",
  Product: "Продукт",
  Project: "Проекты",
  PR: "PR",
  Strategy: "Стратегия",
  Tracker: "Трекинг",
};

const ALL_CONTACT_COMPANIES = "__rollapp_all_contact_companies__";

const ALL_CONTACT_CATEGORIES = "__rollapp_all_contact_categories__";

export function ContactFilters({
  company, category, favoriteOnly, companies, categories, favoriteTotal, hasFilters,
  onCompanyChange, onCategoryChange, onFavoriteChange, onReset,
}) {
  return (
    <div className="contacts-sphere__filters" role="group" aria-label="Фильтры контактов">
      <Select value={company || ALL_CONTACT_COMPANIES} onValueChange={(value) => { onCompanyChange(value === ALL_CONTACT_COMPANIES ? "" : value); }}>
        <SelectTrigger className="contacts-sphere__select" aria-label="Компания">
          <SelectValue>{(value) => value === ALL_CONTACT_COMPANIES ? "Все компании" : value}</SelectValue>
        </SelectTrigger>
        <SelectContent className="contacts-sphere__select-content" align="start" alignItemWithTrigger={false}>
          <SelectItem value={ALL_CONTACT_COMPANIES}>Все компании</SelectItem>
          {companies.map((item) => <SelectItem key={item.company} value={item.company}>{item.company} · {item.count}</SelectItem>)}
        </SelectContent>
      </Select>
      <Select value={category || ALL_CONTACT_CATEGORIES} onValueChange={(value) => { onCategoryChange(value === ALL_CONTACT_CATEGORIES ? "" : value); }}>
        <SelectTrigger className="contacts-sphere__select" aria-label="Категория">
          <SelectValue>{(value) => value === ALL_CONTACT_CATEGORIES ? "Все направления" : (CONTACT_CATEGORY_LABELS[value] || value)}</SelectValue>
        </SelectTrigger>
        <SelectContent className="contacts-sphere__select-content" align="start" alignItemWithTrigger={false}>
          <SelectItem value={ALL_CONTACT_CATEGORIES}>Все направления</SelectItem>
          {categories.map((item) => <SelectItem key={item.category} value={item.category}>{CONTACT_CATEGORY_LABELS[item.category] || item.category} · {item.count}</SelectItem>)}
        </SelectContent>
      </Select>
      <ShadcnButton
        type="button"
        variant="outline"
        className="contacts-sphere__favorite-filter h-[50px] rounded-[15px] px-4"
        data-favorite={favoriteOnly ? "true" : "false"}
        aria-pressed={favoriteOnly}
        onClick={() => { onFavoriteChange(!favoriteOnly); }}
      >
        Избранные{favoriteTotal ? ` · ${favoriteTotal}` : ""}
      </ShadcnButton>
      {hasFilters && <ShadcnButton type="button" variant="ghost" className="contacts-sphere__reset h-11 rounded-full px-4" onClick={onReset}>Сбросить</ShadcnButton>}
    </div>
  );
}
