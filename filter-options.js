import {minimumFilters, publicFilters} from "./providers.js";

// Adds a checkbox for each public filter. Settings and setup share this list.
export function addFilterOptions(container) {
  return publicFilters.map(filter => {
    const row = document.createElement("label");
    row.className = "provider-option";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.id = "public-filter-" + filter.id;
    const label = document.createElement("span");
    label.id = input.id + "-label";
    label.textContent = filter.name;
    const blocks = document.createElement("small");
    blocks.id = input.id + "-blocks";
    blocks.textContent = filter.blocks;
    const detail = document.createElement("small");
    detail.id = input.id + "-status";
    input.setAttribute("aria-labelledby", label.id);
    input.setAttribute("aria-describedby", `${blocks.id} ${detail.id}`);
    row.append(input, label, blocks, detail);
    container.append(row);
    return {...filter, input, detail};
  });
}

export function selectedIds(options) {
  return options.filter(({input}) => input.checked).map(({id}) => id);
}

export function selectionText(count) {
  const missing = minimumFilters - count;
  return missing > 0 ? `Choose ${missing} more. At least three filters must be on.` : `${count} public filters selected.`;
}
