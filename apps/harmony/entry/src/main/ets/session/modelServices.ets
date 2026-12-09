export interface ModelServiceInfo {
  id: string
  name: string
  model: string
}

export interface ModelServiceList {
  services: Array<ModelServiceInfo>
  selectedId: string
}

export function emptyModelServices(): ModelServiceList {
  return { services: [], selectedId: '' }
}
