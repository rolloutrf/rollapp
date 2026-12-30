import { useLayoutEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useSphereSharing } from "@/modules/access/sphere-sharing.jsx";
import { WishListNavigation } from "@/modules/categories/wish-list-navigation.jsx";
import { EditableLifeStrategy } from "./editable-life-strategy.jsx";
import { IdealState } from "./ideal-state.jsx";
import { PersonalDevelopmentPlan } from "./personal-development-plan.jsx";
import { Mission } from "./mission.jsx";
import { FourQuestions } from "./four-questions.jsx";
import { Values } from "./values.jsx";
import { CharacterTraits } from "./character-traits.jsx";
import { Principles, Theses } from "./theses.jsx";
import { identityListGroup } from "../../../shared/modules/shell/sphere-tabs.js";

const listComponents = {
  "four-questions": FourQuestions,
  values: Values,
  character: CharacterTraits,
  "ideal-state": IdealState,
  "personal-development-plan": PersonalDevelopmentPlan,
  "life-strategy": EditableLifeStrategy,
  mission: Mission,
  theses: Theses,
  principles: Principles,
};

export function IdentityLists({ tab }) {
  const group = identityListGroup(tab.id);
  const List = listComponents[tab.id];
  const location = useLocation();
  const navigate = useNavigate();
  const access = useSphereSharing();
  const navigation = useRef(null);
  const params = new URLSearchParams(location.search);
  const shared = access.readOnly || params.has("owner");

  // Changing the sharing scope remounts the page after access is checked.
  useLayoutEffect(() => {
    if (location.state?.focusIdentityList === tab.id && document.activeElement === document.body) {
      navigation.current?.querySelector('[data-list-tile][aria-pressed="true"]')?.focus({ preventScroll: true });
    }
  }, [location.state, tab.id]);

  function selectList(id) {
    if (!id || id === tab.id || shared) return;
    params.set("tab", id);
    navigate({ pathname: location.pathname, search: `?${params}`, hash: location.hash }, {
      replace: true, state: { ...location.state, focusIdentityList: id },
    });
  }

  return <div className="page-stack">
    {!shared && <div className="not-typeset" ref={navigation} data-group-navigation="">
      <WishListNavigation label={group.label} className="mb-0!" items={group.items} value={tab.id} onSelect={selectList} />
    </div>}
    <List />
  </div>;
}
