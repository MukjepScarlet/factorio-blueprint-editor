script.on_init(function()
    -- EXTRACT SERIALIZED DATA
    local l = tonumber(prototypes.entity["FBE-DATA-COUNT"].localised_name)
    local parts = {}
    for i = 1, l, 1 do
        parts[i] = prototypes.entity["FBE-DATA-" .. tostring(i)].localised_name
    end
    local data = load(table.concat(parts))()
    -- Runtime prototypes include inherited collision masks that data.raw omits.
    data.elevatedRailColliders = {}
    for name in pairs(data.entities) do
        if prototypes.entity[name].collision_mask.layers.elevated_rail then
            data.elevatedRailColliders[name] = true
        end
    end
    helpers.write_file('data.json', helpers.table_to_json(data), false, 0)
    error("!EXIT!")
end)
