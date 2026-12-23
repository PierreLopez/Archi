"""Stable keys for the current work catalogue and historical reference files."""

LOT_NAMES = {
    "curage": "Curage",
    "shell": "Démolition, fondations, gros œuvre, façades",
    "vrd": "VRD",
    "surface_cleaning": "Aérogommage, sablage",
    "roofing": "Charpente, couverture, zinguerie",
    "waterproofing": "Étanchéité",
    "green_roof": "Toiture végétalisée",
    "aluminium_joinery": "Menuiseries extérieures aluminium",
    "steel_joinery": "Menuiseries extérieures acier",
    "wood_joinery": "Menuiseries extérieures bois",
    "automation": "Automatismes, volets roulants, portail, garage",
    "partitions": "Plâtrerie, isolation",
    "building_services": "CVC, plomberie",
    "electricity": "Électricité",
    "fireplace": "Foyer bois",
    "flooring": "Chapes, carrelage",
    "waxed_concrete": "Béton ciré",
    "joinery": "Parquet, agencement, cuisine",
    "metalwork": "Serrurerie, métallerie",
    "marble": "Marbrier",
    "mirrors": "Miroitier",
    "paint": "Peintures",
    "pool": "Piscine",
    "landscape": "Paysage",
    "furniture": "Mobilier, banquette extérieure",
    "cleaning": "Nettoyage",
}
LEGACY_LOT_NAMES = {
    "demolition": "Dépose et démolition",
    "structure": "Gros œuvre et structure",
    "plumbing": "Plomberie et sanitaires",
    "hvac": "Chauffage et ventilation",
}


MERGED_LOT_KEYS = {
    "shell": ("demolition", "structure"),
    "building_services": ("plumbing", "hvac"),
}
