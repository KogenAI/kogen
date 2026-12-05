package provider

import "slices"

// strictWireTools prepares the opted-in strict definitions of a Responses or Chat
// Completions request. A strict definition whose parameters break strict mode (a declared
// property that is not required, or an object schema without Boolean additionalProperties:
// false) is refused locally, naming the tool and the property, before anything is sent;
// it is never rewritten for compatibility. A profile marked strict_tools "unsupported"
// sends the same schema with strict false and reports the downgrade for the attempt
// record. Caller definitions are never modified.
func strictWireTools(tools []any, role Role) ([]any, bool, error) {
	marked := false
	if p := ResolveProfile(role); p != nil {
		marked = p.Settings.StrictTools == "unsupported"
	}
	out, downgraded := tools, false
	for i, t := range tools {
		m, ok := asMap(t)
		if !ok || m["strict"] != true {
			continue
		}
		name, _ := m["name"].(string)
		raw, err := encodeJSON(m["parameters"])
		var params any
		if err == nil {
			params, err = decodeJSON(raw)
		}
		root, ok := asMap(params)
		if err != nil || !ok || root["type"] != "object" {
			return nil, false, providerFail("unsupported_capability", "strict tool "+name+" cannot be sent: parameters must be an object schema")
		}
		if prop, why := strictFault(root, "parameters"); prop != "" {
			return nil, false, providerFail("unsupported_capability", "strict tool "+name+" cannot be sent: "+prop+" "+why+
				"; strict mode requires every declared property to be required and every object schema to set additionalProperties: false")
		}
		if marked {
			if !downgraded {
				out, downgraded = append([]any(nil), tools...), true
			}
			cp := make(map[string]any, len(m))
			for k, v := range m {
				cp[k] = v
			}
			cp["strict"] = false
			out[i] = cp
		}
	}
	return out, downgraded, nil
}

// strictFault names the first property (by its schema path) that breaks strict mode, with
// the reason; "" when every object schema is closed and every declared property required.
// This is the strict-mode shape check only, not general JSON Schema validation.
func strictFault(v any, path string) (string, string) {
	x, ok := asMap(v)
	if !ok {
		return "", ""
	}
	object := x["type"] == "object"
	if types, ok := x["type"].([]any); ok {
		object = object || slices.Contains(types, any("object"))
	}
	props, hasProps := asMap(x["properties"])
	object = object || hasProps
	if object {
		if closed, ok := x["additionalProperties"].(bool); !ok || closed {
			return path, "is an object schema without additionalProperties: false"
		}
		required := map[string]bool{}
		if list, ok := asList(x["required"]); ok {
			for _, e := range list {
				if s, ok := e.(string); ok {
					required[s] = true
				}
			}
		}
		for _, name := range sortedKeys(props) {
			if !required[name] {
				return path + "." + name, "is a declared property that is not required"
			}
		}
	}
	for _, key := range []string{"properties", "$defs", "definitions", "patternProperties", "dependentSchemas"} {
		children, _ := asMap(x[key])
		for _, name := range sortedKeys(children) {
			at := path + "." + name
			if key != "properties" {
				at = path + "." + key + "." + name
			}
			if p, why := strictFault(children[name], at); p != "" {
				return p, why
			}
		}
	}
	for _, key := range []string{"items", "anyOf", "oneOf", "allOf", "prefixItems", "contains", "not", "if", "then", "else", "propertyNames", "additionalProperties", "unevaluatedProperties", "unevaluatedItems"} {
		at := path + "." + key
		if list, ok := asList(x[key]); ok {
			for i, child := range list {
				if p, why := strictFault(child, at+"["+itoa(int64(i))+"]"); p != "" {
					return p, why
				}
			}
		} else if p, why := strictFault(x[key], at); p != "" {
			return p, why
		}
	}
	return "", ""
}

func sortedKeys(m map[string]any) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	return keys
}
