"""Contratos do mapa geográfico de instituições e suas referências visuais."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


# Status da entrada mostrado na ficha da maquete; nulo mantém o da maquete.
AccessStatus = Literal["confirmed", "unconfirmed"]


class GeoInput(BaseModel):
    model_config = ConfigDict(extra="forbid", protected_namespaces=("model_validate", "model_dump"))

    @field_validator("name", "category", "kind", check_fields=False)
    @classmethod
    def normalize_required_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if len(value) < 2:
            raise ValueError("O campo deve ter pelo menos 2 caracteres.")
        return value

    @field_validator("description", "floor", "label", "access_description", check_fields=False)
    @classmethod
    def normalize_optional_text(cls, value: str | None) -> str | None:
        return value.strip() or None if value is not None else None


class CampusCreate(GeoInput):
    name: str = Field(min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    model_key: str | None = Field(default=None, max_length=80, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
    center_lat: float = Field(ge=-90, le=90, allow_inf_nan=False)
    center_lng: float = Field(ge=-180, le=180, allow_inf_nan=False)
    zoom: int = Field(default=17, ge=1, le=22)
    active: bool = True


class CampusUpdate(GeoInput):
    name: str | None = Field(default=None, min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    center_lat: float | None = Field(default=None, ge=-90, le=90, allow_inf_nan=False)
    center_lng: float | None = Field(default=None, ge=-180, le=180, allow_inf_nan=False)
    zoom: int | None = Field(default=None, ge=1, le=22)
    active: bool | None = None


class CampusResponse(BaseModel):
    id: str
    name: str
    description: str | None
    model_key: str | None = None
    model_defaults_applied: bool = False
    center_lat: float
    center_lng: float
    zoom: int
    active: bool
    created_at: datetime
    updated_at: datetime
    model_config = ConfigDict(from_attributes=True, protected_namespaces=("model_validate", "model_dump"))


class BuildingCreate(GeoInput):
    name: str = Field(min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    category: str = Field(default="predio", min_length=2, max_length=100)
    model_destination_id: str | None = Field(default=None, max_length=80, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
    entrance_lat: float = Field(ge=-90, le=90, allow_inf_nan=False)
    entrance_lng: float = Field(ge=-180, le=180, allow_inf_nan=False)
    active: bool = True


class BuildingUpdate(GeoInput):
    name: str | None = Field(default=None, min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    category: str | None = Field(default=None, min_length=2, max_length=100)
    entrance_lat: float | None = Field(default=None, ge=-90, le=90, allow_inf_nan=False)
    entrance_lng: float | None = Field(default=None, ge=-180, le=180, allow_inf_nan=False)
    active: bool | None = None


class BuildingNameUpdate(GeoInput):
    name: str = Field(min_length=2, max_length=200)


class BuildingAccessUpdate(GeoInput):
    """Referência de acesso da ficha da maquete; nulos voltam ao que vem com a maquete."""

    access_status: AccessStatus | None = None
    access_description: str | None = Field(default=None, max_length=2000)


class PlacePhotoResponse(BaseModel):
    id: str
    caption: str | None
    sort_order: int
    url: str


class BuildingResponse(BaseModel):
    public_code: str
    photos: list[PlacePhotoResponse] = Field(default_factory=list)
    id: str
    campus_id: str
    name: str
    description: str | None
    category: str
    model_destination_id: str | None = None
    access_status: AccessStatus | None = None
    access_description: str | None = None
    entrance_lat: float
    entrance_lng: float
    active: bool
    created_at: datetime
    updated_at: datetime
    model_config = ConfigDict(from_attributes=True, protected_namespaces=("model_validate", "model_dump"))


class SpaceCreate(GeoInput):
    building_id: str = Field(min_length=1)
    name: str = Field(min_length=2, max_length=200)
    kind: str = Field(default="outro", min_length=2, max_length=100)
    floor: str | None = Field(default=None, max_length=50)
    description: str | None = Field(default=None, max_length=2000)
    active: bool = True


class SpaceDetailsUpdate(GeoInput):
    name: str | None = Field(default=None, min_length=2, max_length=200)
    kind: str | None = Field(default=None, min_length=2, max_length=100)
    floor: str | None = Field(default=None, max_length=50)
    description: str | None = Field(default=None, max_length=2000)
    active: bool | None = None


class SpaceResponse(BaseModel):
    public_code: str
    photos: list[PlacePhotoResponse] = Field(default_factory=list)
    id: str
    campus_id: str
    building_id: str
    name: str
    kind: str
    floor: str | None
    description: str | None
    active: bool
    created_at: datetime
    updated_at: datetime
    model_config = ConfigDict(from_attributes=True)


class LandmarkCreate(GeoInput):
    name: str = Field(min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    lat: float = Field(ge=-90, le=90, allow_inf_nan=False)
    lng: float = Field(ge=-180, le=180, allow_inf_nan=False)
    active: bool = True


class LandmarkUpdate(GeoInput):
    name: str | None = Field(default=None, min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    lat: float | None = Field(default=None, ge=-90, le=90, allow_inf_nan=False)
    lng: float | None = Field(default=None, ge=-180, le=180, allow_inf_nan=False)
    active: bool | None = None


class LandmarkResponse(BaseModel):
    id: str
    campus_id: str
    public_code: str
    name: str
    description: str | None
    lat: float
    lng: float
    active: bool
    photos: list[PlacePhotoResponse] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime
    model_config = ConfigDict(from_attributes=True)


PlaceType = Literal["building", "space", "landmark"]


class PublicGeoCampusResponse(BaseModel):
    campuses: list[CampusResponse]
    buildings: list[BuildingResponse]
    spaces: list[SpaceResponse]
    landmarks: list[LandmarkResponse]


class PublicPlaceResponse(BaseModel):
    type: PlaceType
    campus: CampusResponse
    place: BuildingResponse | SpaceResponse | LandmarkResponse
    building: BuildingResponse | None = None
    spaces: list[SpaceResponse] = Field(default_factory=list)
