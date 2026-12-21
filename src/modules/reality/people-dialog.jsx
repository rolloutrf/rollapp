import { useId, useState } from "react";
import { Check, Search, X } from "lucide-react";
import { ControlBar } from "@/components/control-bar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Avatar } from "@/modules/profile/profile-avatar";

const appearances = { auto: "Нейтральный", female: "Женский", male: "Мужской" };

function FriendsList({ friends, selectedId, onPick }) {
  const [search, setSearch] = useState("");
  const searchable = friends.length > 5;
  const query = searchable ? search.trim().toLowerCase().replace(/^@/, "") : "";
  const matches = query
    ? friends.filter(({ name, username }) => [name, username].some((value) => value?.toLowerCase().includes(query)))
    : friends;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {searchable ? (
        <InputGroup>
          <InputGroupAddon>
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label="Поиск по друзьям"
            placeholder="Поиск по друзьям"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </InputGroup>
      ) : (
        <h3 className="font-medium">Друзья</h3>
      )}
      {matches.length ? (
        <ul className="flex min-w-0 flex-col gap-1" aria-label="Друзья">
          {matches.map((person) => {
            const active = selectedId === person.id;
            return (
              <li key={person.id} className="min-w-0">
                <Button
                  type="button"
                  variant={active ? "secondary" : "ghost"}
                  data-content-control=""
                  className="w-full justify-start gap-2 px-2 text-left font-normal"
                  aria-pressed={active}
                  aria-label={person.name}
                  title={person.name}
                  onClick={() => onPick(person.id)}
                >
                  <Avatar user={person} size="sm" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{person.name}</span>
                  {active && <Check aria-hidden="true" />}
                </Button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p role="status" className="text-muted-foreground">
          Никого не нашли. Попробуйте другое имя.
        </p>
      )}
    </div>
  );
}

export function PeopleDialog({
  open,
  onOpenChange,
  viewer,
  friends,
  selectedId,
  onPick,
  onTogether,
  appearance = "auto",
  onAppearance,
}) {
  const appearanceId = useId();
  if (!viewer) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="rollapp-body flex min-w-0 flex-col gap-3 sm:max-w-md">
        <ControlBar className="flex shrink-0 items-center justify-between gap-2">
          <DialogTitle>Люди в сцене</DialogTitle>
          <DialogClose render={<Button variant="outline" size="icon" data-control-icon aria-label="Закрыть" />}>
            <X aria-hidden="true" />
          </DialogClose>
        </ControlBar>
        <div className="min-h-0 min-w-0 overflow-y-auto overscroll-contain p-1">
          <div className="flex flex-col gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <Avatar user={viewer} size="sm" aria-hidden="true" />
              <span className="min-w-0 truncate font-medium" title={viewer.name}>
                {viewer.name}
              </span>
              <span className="text-xs text-muted-foreground">Вы</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Label htmlFor={appearanceId} className="text-rollapp-body">
                Мой образ
              </Label>
              <Select value={appearance} onValueChange={(value) => value && onAppearance(value)}>
                <SelectTrigger id={appearanceId} className="min-w-0 grow basis-48">
                  <SelectValue>{(value) => appearances[value]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(appearances).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <p className="text-xs text-muted-foreground">Выбор образа сохраняется на этом устройстве.</p>
            {friends.length ? (
              <FriendsList
                friends={friends}
                selectedId={selectedId}
                onPick={(id) => {
                  onPick(id);
                  onOpenChange(false);
                }}
              />
            ) : (
              <div className="flex flex-col gap-2">
                <h3 className="font-medium">В сцене пока только вы</h3>
                <p className="text-muted-foreground">Здесь появятся друзья, с которыми у вас взаимная подписка.</p>
              </div>
            )}
          </div>
        </div>
        {friends.length > 0 && (
          <ControlBar className="shrink-0">
            <Button
              type="button"
              className="w-full"
              onClick={() => {
                onTogether();
                onOpenChange(false);
              }}
            >
              Вместе на площади
            </Button>
          </ControlBar>
        )}
      </DialogContent>
    </Dialog>
  );
}
