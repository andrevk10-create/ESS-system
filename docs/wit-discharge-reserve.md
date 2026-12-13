# Prijsafhankelijke ontlaadreserve (adviesfase)

De planner reserveert beschikbare energie boven de profiel-SOC voor de duurste bekende kwartieren vóór de eerstvolgende geplande netlaadsessie. Hij gebruikt het geleerde woningprofiel, conservatieve PV-prognose, maximaal ontlaadvermogen en een aangenomen ontlaadrendement van 95%. Een prijsverschil van minimaal 3 cent/kWh voorkomt triviale verschuivingen. Bij voldoende capaciteit of ontbrekende gegevens wordt geen Hold geadviseerd.

De dashboardmelding is expliciet advies; er worden geen nieuwe Modbus-opdrachten verstuurd. De VPP Hold-functie schrijft een tijdschema (30411 e.v.), wat de huidige transportcontroller als externe planning blokkeert. De bestaande release wist dit schema niet. Voordat automatisch Hold kan worden geactiveerd, moeten eigenaarschap, bevestiging, volledige release, herstel na restart en werking op de WIT 18K-HU worden getest. Gebruik geen 0%-remote-setpoint als vervanging voor Hold.
