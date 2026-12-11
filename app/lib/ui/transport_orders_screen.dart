import 'package:flutter/material.dart';
import '../data/pointage_repository.dart';
import '../data/sqlserver_api.dart';
import '../domain/transport_order.dart';
import '../domain/order_iso.dart';
import '../domain/navis_receipt.dart';

class TransportOrdersScreen extends StatefulWidget {
  const TransportOrdersScreen({
    super.key,
    required this.repository,
    required this.direction,
  });
  final PointageRepository repository;
  final String direction;
  @override
  State<TransportOrdersScreen> createState() => _TransportOrdersScreenState();
}

class _TransportOrdersScreenState extends State<TransportOrdersScreen> {
  List<TransportOrderItem> items = [];
  String query = '';
  String? error;
  bool loading = true;
  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    setState(() {
      loading = true;
      error = null;
    });
    try {
      final rows = await widget.repository.transportOrderItems();
      if (mounted) setState(() => items = rows);
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Future<void> edit([TransportOrder? order]) async {
    final saved = await Navigator.push<bool>(
      context,
      MaterialPageRoute(
        builder: (_) => CreateTransportOrderScreen(
          repository: widget.repository,
          direction: widget.direction,
          order: order,
        ),
      ),
    );
    if (saved == true) await load();
  }

  Future<void> chooseOrder(TransportOrder order)async{
    final available=order.items.where((i)=>i.active&&!i.expired&&i.remaining>0).toList();
    if(available.isEmpty)return;
    if(available.length==1){Navigator.pop(context,available.single);return;}
    final selected=await showModalBottomSheet<TransportOrderItem>(context:context,showDragHandle:true,builder:(sheet)=>SafeArea(child:Column(mainAxisSize:MainAxisSize.min,children:[
      ListTile(title:Text('${order.kind} ${order.reference}'),subtitle:const Text('Choisissez un article')),
      for(final item in available)ListTile(title:Text('${item.armateur} · ${item.iso}'),subtitle:Text('${item.remaining} disponibles'),onTap:()=>Navigator.pop(sheet,item)),
    ])));
    if(selected!=null&&mounted)Navigator.pop(context,selected);
  }

  Future<void> editDeadline(TransportOrder order) async {
    final picked=await showDatePicker(context:context,initialDate:DateTime.tryParse(order.validUntil??'')??DateTime.now(),
      firstDate:DateTime(2000),lastDate:DateTime(2100),helpText:order.deadlineLabel);
    if(picked==null||!mounted)return;
    final until=picked.toIso8601String().split('T').first;
    final accepted=await showDialog<bool>(context:context,builder:(dialog)=>AlertDialog(
      title:Text(order.deadlineLabel),content:Text('${order.kind} ${order.reference}\nNouvelle date : ${picked.day.toString().padLeft(2,'0')}/${picked.month.toString().padLeft(2,'0')}/${picked.year}'),
      actions:[TextButton(onPressed:()=>Navigator.pop(dialog,false),child:const Text('Annuler')),
        FilledButton(onPressed:()=>Navigator.pop(dialog,true),child:const Text('Enregistrer'))]));
    if(accepted!=true||!mounted)return;
    setState(()=>loading=true);
    try{
      await widget.repository.updateTransportOrderDeadline(orderId:order.id,expectedVersion:order.version,validUntil:until);
      if(!mounted)return;
      await load();
    }catch(e){
      if(mounted)setState((){error=e.toString();loading=false;});
    }
  }

  @override
  Widget build(BuildContext context) {
    final kind = widget.direction == 'LIVRAISON' ? 'EDO' : 'ERO';
    final orders = TransportOrder.group(items)
        .where(
          (o) =>
              o.direction == widget.direction &&
              '${o.kind} ${o.reference} ${o.items.map((i) => '${i.armateur} ${i.iso}').join(' ')}'
                  .toUpperCase()
                  .contains(query.toUpperCase()),
        )
        .toList();
    return Scaffold(
      appBar: AppBar(
        title: Text(
          '$kind · ${widget.direction == 'LIVRAISON' ? 'Livraison' : 'Restitution'}',
        ),
        actions: [
          IconButton(
            tooltip: 'Actualiser',
            onPressed: load,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.all(16),
            child: Row(children:[Expanded(child:TextField(
              decoration: const InputDecoration(
                prefixIcon: Icon(
                  Icons.search,
                  semanticLabel: 'Rechercher un ordre',
                ),
              ),
              onChanged: (v) => setState(() => query = v),
            )),const SizedBox(width:12),FilledButton.icon(onPressed:()=>edit(),icon:const Icon(Icons.add),label:Text('Créer un $kind'))]),
          ),
          if (loading) const LinearProgressIndicator(),
          if (error != null) Text('Chargement impossible : $error'),
          Expanded(
            child: RefreshIndicator(
              onRefresh: load,
              child: ListView(
                padding: const EdgeInsets.fromLTRB(12, 0, 12, 90),
                children: [
                  if (!loading && error == null && orders.isEmpty)
                    ListTile(title: Text('Aucun $kind. Créez un $kind.')),
                  for (final o in orders)
                    Card(
                      child: Column(
                        children: [
                          ListTile(
                            onTap:()=>chooseOrder(o),
                            title: Text('${o.kind} ${o.reference}'),
                            subtitle: Text(
                              '${o.items.length} article(s) · Quantité totale : ${o.items.fold<int>(0, (n, i) => n + i.quantity)}${o.validUntil==null?'':'\n${o.deadlineLabel} : ${o.validUntil}${o.expired?' · EXPIRÉ':''}'}',
                            ),
                            trailing: TextButton.icon(
                              onPressed: () => edit(o),
                              icon: const Icon(Icons.edit_outlined),
                              label: const Text('Modifier'),
                            ),
                          ),
                          if(o.canEditDeadline&&o.items.first.active)
                            Align(alignment:Alignment.centerRight,child:TextButton.icon(
                              onPressed:loading?null:()=>editDeadline(o),icon:const Icon(Icons.event_outlined),
                              label:Text('Modifier la date · ${o.kind}'))),
                          for (final i in o.items)
                            ListTile(
                              onTap:i.active&&!i.expired&&i.remaining>0?()=>Navigator.pop(context,i):null,
                              title: Text('${i.armateur} · ISO ${i.iso}'),
                              subtitle: Text(
                                'Autorisés : ${i.quantity}\nRéservés : ${i.reserved} · Effectués : ${i.completed} · Disponibles : ${i.remaining}${i.expired?'\nOrdre expiré : utilisation bloquée':!i.active?'\nOrdre inactif':i.remaining<=0?'\nQuantité épuisée':''}',
                              ),
                              isThreeLine: true,
                              trailing: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  IconButton(
                                    tooltip: 'Sélectionner cet article',
                                    onPressed: i.active && !i.expired && i.remaining > 0
                                        ? () => Navigator.pop(context, i)
                                        : null,
                                    icon: const Icon(Icons.chevron_right),
                                  ),
                                ],
                              ),
                            ),
                        ],
                      ),
                    ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _OrderRow {
  _OrderRow({
    this.id,
    this.armateur,
    String iso = '',
    int quantity = 1,
    this.allocated = 0,
    this.used = false,
  }) : originalIso=iso,selectedIso=iso.isEmpty?null:iso,iso = TextEditingController(text: iso),
       quantity = TextEditingController(text: '$quantity');
  final String? id;
  String? armateur;
  final TextEditingController iso, quantity;
  final String originalIso;
  String? selectedIso;
  final int allocated;
  final bool used;
  void dispose() {
    iso.dispose();
    quantity.dispose();
  }
}

class CreateTransportOrderScreen extends StatefulWidget {
  const CreateTransportOrderScreen({
    super.key,
    required this.repository,
    required this.direction,
    this.order,
  });
  final PointageRepository repository;
  final String direction;
  final TransportOrder? order;
  @override
  State<CreateTransportOrderScreen> createState() =>
      _CreateTransportOrderScreenState();
}

class _CreateTransportOrderScreenState
    extends State<CreateTransportOrderScreen> {
  final form = GlobalKey<FormState>();
  final reference = TextEditingController();
  final carrierText=TextEditingController(),untilText=TextEditingController();
  String? carrier;
  DateTime? validUntil;
  bool get legacyMixed=>order!=null&&order!.items.map((i)=>i.armateur).toSet().length>1;
  bool get carrierLocked=>order?.items.any((i)=>i.hasHistory)??false;
  final rows = <_OrderRow>[];
  List<OperatorRecord> operators = [];
  List<String> isoCodes=[...OrderIso.codes];
  bool allowedIso(String value)=>isoCodes.contains(value)||NavisReceipt.canRegister(value);
  String? enteredCarrier(){
    final text=carrierText.text.trim();
    for(final op in operators){if(text=='${op.id} · ${op.name}'||text.toUpperCase()==op.id)return op.id;}
    return RegExp(r'^[A-Z0-9_-]{2,64}$').hasMatch(text.toUpperCase())?text.toUpperCase():null;
  }
  TransportOrder? order, duplicate;
  late String kind;
  String get deadlineLabel=>kind=='ERO'?'Date de restitution limite':'Date d’enlèvement';
  bool get deadlineEditable=>order==null||!widget.repository.usesSql||order!.canEditDeadline;
  bool busy = false, conflict = false;
  bool operatorsLoading = true;
  String? operatorsError;
  String? error;
  @override
  void initState() {
    super.initState();
    kind = widget.direction == 'LIVRAISON' ? 'EDO' : 'ERO';
    order = widget.order;
    fillRows();
    loadOperators();
  }

  void fillRows() {
    for (final r in rows) {
      r.dispose();
    }
    rows.clear();
    if (order case final o?) {
      reference.text = o.reference;
      kind = o.kind;
      carrier=o.items.first.armateur;
      validUntil=DateTime.tryParse(o.validUntil??'');
      untilText.text=validUntil==null?'':displayDate(validUntil!);
      for (final i in o.items) {
        rows.add(
          _OrderRow(
            id: i.id,
            armateur: i.armateur,
            iso: i.iso,
            quantity: i.quantity,
            allocated: i.reserved + i.completed,
            used: i.hasHistory,
          ),
        );
      }
    } else {
      rows.add(_OrderRow());
    }
    final op=operators.where((o)=>o.id==carrier).firstOrNull;
    carrierText.text=op==null?(carrier??''):'${op.id} · ${op.name}';
  }
  String displayDate(DateTime day)=>'${day.day.toString().padLeft(2,'0')}/${day.month.toString().padLeft(2,'0')}/${day.year}';
  Future<void> chooseDate()async{
    final now=DateTime.now();
    final chosen=await showDatePicker(context:context,initialDate:validUntil??now,
      firstDate:DateTime(2000),lastDate:DateTime(2100),helpText:deadlineLabel);
    if(chosen!=null&&mounted)setState((){validUntil=chosen;untilText.text=displayDate(chosen);});
  }

  Future<void> loadOperators() async {
    if (mounted) {
      setState(() {
        operatorsLoading = true;
        operatorsError = null;
      });
    }
    try {
      final result = await widget.repository.operators();
      final types=await widget.repository.isoTypes();
      if (mounted) {
        setState(() {
          operators = result;
          isoCodes=[for(final type in types)type['iso_code'] as String];
          final current=result.where((o)=>o.id==carrier).firstOrNull;
          carrierText.text=current==null?(carrier??''):'${current.id} · ${current.name}';
        });
      }
    } catch (e) {
      if (mounted) setState(() => operatorsError = e.toString());
    } finally {
      if (mounted) setState(() => operatorsLoading = false);
    }
  }

  Future<void> refreshOrder() async {
    setState(() => busy = true);
    try {
      final all = await widget.repository.transportOrderItems();
      final updated = TransportOrder.group(
        all,
      ).where((o) => o.id == order!.id).firstOrNull;
      if (updated == null) throw StateError('Ordre introuvable');
      if (mounted) {
        setState(() {
          order = updated;
          fillRows();
          error = null;
          conflict = false;
        });
      }
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<TransportOrder?> existingOrder() async {
    final all = await widget.repository.transportOrderItems();
    final ref = reference.text.trim().toUpperCase();
    return TransportOrder.group(
      all,
    ).where((o) => o.reference.trim().toUpperCase() == ref).firstOrNull;
  }

  @override
  void dispose() {
    reference.dispose();
    carrierText.dispose();untilText.dispose();
    for (final r in rows) {
      r.dispose();
    }
    super.dispose();
  }

  Future<void> save() async {
    if(busy)return;
    if(!legacyMixed&&!carrierLocked){carrier=enteredCarrier();for(final row in rows){row.armateur=carrier;}}
    for(final row in rows){if(!row.used&&allowedIso(row.iso.text.trim().toUpperCase()))row.selectedIso=row.iso.text.trim().toUpperCase();}
    final validForm=form.currentState!.validate();
    String? invalid;
    if(reference.text.trim().isEmpty)invalid='Référence requise';
    if(validUntil==null)invalid='$deadlineLabel requise';
    if(!legacyMixed){
      final op=operators.where((o)=>o.id==carrier).firstOrNull;
      final label=op==null?carrier:'${op.id} · ${op.name}';
      if(carrier==null||(carrierLocked&&carrierText.text.trim()!=label))invalid='Saisissez un code de ligne maritime valide';
    }
    for(final row in rows){
      if(row.selectedIso!=row.iso.text.trim().toUpperCase()||(!allowedIso(row.iso.text.trim().toUpperCase())&&!(row.used&&row.iso.text==row.originalIso)))invalid='Code ISO non reconnu : vérifiez les 4 caractères';
      final n=int.tryParse(row.quantity.text.trim()),min=row.allocated>0?row.allocated:1;
      if(n==null||n<min||n>1000000)invalid='Quantité totale invalide : au moins $min, au plus 1 000 000.';
    }
    if(!validForm||invalid!=null){setState(()=>error=invalid);return;}
    if(!legacyMixed && (carrier==null||rows.any((r)=>r.armateur!=carrier))){
      setState(()=>error='Tous les articles doivent appartenir au même armateur.');return;
    }
    final keys = rows
        .map((r) => '${r.armateur}|${r.iso.text.trim().toUpperCase()}')
        .toList();
    if (keys.toSet().length != keys.length) {
      setState(
        () => error =
            'Un seul article par armateur et code ISO. Modifiez sa quantité.',
      );
      return;
    }
    setState(() {
      busy = true;
      error = null;
      duplicate = null;
    });
    try {
      final payload = [
        for (final r in rows)
          <String, dynamic>{
            if (r.id != null) 'id': r.id,
            'iso_code': r.iso.text.trim().toUpperCase(),
            'armateur_id': r.armateur,
            'quantity': int.parse(r.quantity.text.trim()),
          },
      ];
      if (order == null) {
        final found = await existingOrder();
        if (found != null) {
          if (mounted) {
            setState(() {
              duplicate = found;
              error =
                  'Cette référence désigne déjà un ordre. Ouvrez-le pour ajouter de la quantité.';
            });
          }
          return;
        }
        await widget.repository.createTransportOrder(
          kind: kind,
          direction: widget.direction,
          reference: reference.text.trim().toUpperCase(),
          armateur: rows.first.armateur!,
          items: payload,
          validUntil:validUntil!.toIso8601String().split('T').first,
        );
      } else {
        await widget.repository.updateTransportOrder(
          orderId: order!.id,
          expectedVersion: order!.version,
          items: payload,
          validUntil:validUntil!.toIso8601String().split('T').first,
        );
      }
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      final duplicateError =
          e.toString().contains('23505') ||
          e is SqlApiException && e.code == 'duplicate_reference';
      if (duplicateError && order == null) {
        try {
          duplicate = await existingOrder();
        } catch (_) {
          /* Keep the original error. */
        }
      }
      if (mounted) {
        setState(() {
          conflict =
              e.toString().contains('40001') ||
              e is SqlApiException && e.code == 'conflict_refresh_required';
          error = conflict
              ? 'Ordre modifié par un autre utilisateur. Actualisez avant de réappliquer vos changements.'
              : duplicateError
              ? 'Cette référence existe déjà. Ouvrez l’ordre existant.'
              : e.toString();
        });
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> openDuplicate() async {
    final saved = await Navigator.push<bool>(
      context,
      MaterialPageRoute(
        builder: (_) => CreateTransportOrderScreen(
          repository: widget.repository,
          direction: duplicate!.direction,
          order: duplicate,
        ),
      ),
    );
    if (saved == true && mounted) Navigator.pop(context, true);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(
        order == null
            ? 'Créer un $kind'
            : 'Modifier ${order!.kind} ${order!.reference}',
      ),
    ),
    body: AbsorbPointer(
      absorbing: busy,
      child: Form(
        key: form,
        child: ListView(
          padding: const EdgeInsets.all(20),
          children: [
            if (order == null)
              DropdownMenuFormField<String>(
                key: const ValueKey('order-type'),
                enabled: false,
                initialSelection: kind,
                label: const Text('Type d’ordre'),
                expandedInsets: EdgeInsets.zero,
                selectOnly: true,
                dropdownMenuEntries: const [
                  DropdownMenuEntry(value: 'EDO', label: 'EDO · Livraison'),
                  DropdownMenuEntry(value: 'ERO', label: 'ERO · Restitution'),
                ],
              ),
            if (order == null) const SizedBox(height: 32),
            TextFormField(
              controller: reference,
              readOnly: order != null,
              maxLength: 150,
              textCapitalization: TextCapitalization.characters,
              decoration: const InputDecoration(labelText: 'Référence *'),
              validator: (v) =>
                  v == null || v.trim().isEmpty ? 'Référence requise' : null,
            ),
            const SizedBox(height: 24),
            if(legacyMixed)
              const Text('Ordre historique multi-armateurs : les lignes existantes sont conservées. Aucun nouvel article ne peut être ajouté.')
            else DropdownMenuFormField<String>(
              key:const ValueKey('order-carrier'),controller:carrierText,initialSelection:carrier,
              enabled:!carrierLocked&&!operatorsLoading&&operatorsError==null&&operators.isNotEmpty,
              expandedInsets:EdgeInsets.zero,menuHeight:280,enableFilter:true,enableSearch:true,requestFocusOnTap:true,
              label:const Text('Armateur *'),hintText:'Code existant ou nouveau',
              dropdownMenuEntries:[for(final o in operators)DropdownMenuEntry(value:o.id,label:'${o.id} · ${o.name}'),
                if(carrierLocked&&carrier!=null&&!operators.any((o)=>o.id==carrier))DropdownMenuEntry(value:carrier!,label:carrier!,enabled:false)],
              onSelected:(value)=>setState((){carrier=value;for(final r in rows){r.armateur=value;}}),
              validator:(value){final op=operators.where((o)=>o.id==value).firstOrNull;
                if(carrierLocked&&value==carrier&&carrierText.text.trim()==(op==null?carrier:'${op.id} · ${op.name}'))return null;
                return enteredCarrier()!=null?null:'Saisissez un code de ligne maritime valide';},
            ),
            const SizedBox(height:24),
            TextFormField(key:const ValueKey('order-valid-until'),controller:untilText,readOnly:true,
              onTap:deadlineEditable?chooseDate:null,decoration:InputDecoration(labelText:'$deadlineLabel *',suffixIcon:const Icon(Icons.calendar_month),
                helperText:deadlineEditable?'Utilisable jusqu’à la fin de cette journée, heure du Maroc.':'Date gérée par l’administrateur ou l’échange EDI.'),
              validator:(_)=>validUntil==null?'$deadlineLabel requise':null),
            const SizedBox(height:24),
            const Text(
              'Articles et quantités totales autorisées',
              style: TextStyle(fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 12),
            if (operatorsLoading)
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 12),
                child: LinearProgressIndicator(
                  semanticsLabel: 'Chargement des armateurs',
                ),
              )
            else if (operatorsError != null || operators.isEmpty)
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        operatorsError != null
                            ? 'Impossible de charger les armateurs. Vérifiez la connexion puis réessayez.'
                            : 'Aucun armateur configuré. L’administrateur doit initialiser le catalogue avant de créer un ordre.',
                      ),
                      TextButton.icon(
                        onPressed: loadOperators,
                        icon: const Icon(Icons.refresh),
                        label: const Text('Actualiser les armateurs'),
                      ),
                    ],
                  ),
                ),
              ),
            for (var index = 0; index < rows.length; index++)
              itemForm(rows[index], index),
            if (rows.length < 50&&!legacyMixed)
              TextButton.icon(
                onPressed: () => setState(
                  () => rows.add(_OrderRow(armateur: carrier)),
                ),
                icon: const Icon(Icons.add),
                label: const Text('Ajouter un article'),
              ),
            const Text(
              'Une visite réserve 1 unité par conteneur. Les articles déjà utilisés conservent leur ISO et leur armateur.',
            ),
            if (error != null)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 12),
                child: Text(
                  error!,
                  style: TextStyle(color: Theme.of(context).colorScheme.error),
                ),
              ),
            if (duplicate != null)
              TextButton(
                onPressed: openDuplicate,
                child: const Text('Ouvrir l’ordre existant'),
              ),
            if (conflict)
              TextButton(
                onPressed: refreshOrder,
                child: const Text('Actualiser et remplacer le formulaire'),
              ),
            const SizedBox(height: 20),
            FilledButton(
              onPressed:
                  busy ||
                      conflict ||
                      operatorsLoading ||
                      operatorsError != null ||
                      operators.isEmpty
                  ? null
                  : save,
              child: Text(
                busy
                    ? 'Enregistrement…'
                    : order == null
                    ? 'Créer l’$kind'
                    : 'Enregistrer les modifications',
              ),
            ),
          ],
        ),
      ),
    ),
  );
  Widget itemForm(_OrderRow r, int index) {
    return Card(
      key: ObjectKey(r),
      margin: const EdgeInsets.symmetric(vertical: 10),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          children: [
            Row(
              children: [
                Expanded(child: Text('Article ${index + 1}')),
                if (rows.length > 1)
                  IconButton(
                    tooltip: r.used
                        ? 'Conservé pour l’historique : cet article est déjà lié à une visite.'
                        : 'Supprimer l’article',
                    icon: const Icon(Icons.delete_outline),
                    onPressed: r.used
                        ? null
                        : () => setState(() {
                            rows.remove(r);
                            r.dispose();
                          }),
                  ),
              ],
            ),
            const SizedBox(height: 24),
            if(legacyMixed) ...[Text('Armateur : ${r.armateur}'),const SizedBox(height:24)],
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: DropdownMenuFormField<String>(
                    key:ValueKey('order-iso-$index'),controller:r.iso,initialSelection:r.iso.text.isEmpty?null:r.iso.text,
                    enabled:!r.used,expandedInsets:EdgeInsets.zero,menuHeight:260,enableFilter:true,enableSearch:true,requestFocusOnTap:true,
                    label:Text('ISO article ${index+1}'),
                    dropdownMenuEntries:[for(final code in isoCodes)DropdownMenuEntry(value:code,label:code),
                      if(r.used&&!isoCodes.contains(r.iso.text))DropdownMenuEntry(value:r.iso.text,label:r.iso.text,enabled:false)],
                    onSelected:(v)=>setState(()=>r.selectedIso=v),
                    validator:(v)=>allowedIso(r.iso.text.trim().toUpperCase())||(r.used&&r.iso.text==r.originalIso)?null:'Code ISO non reconnu : vérifiez les 4 caractères',
                  ),
                ),
                const SizedBox(width: 20),
                Expanded(
                  child: TextFormField(
                    controller: r.quantity,
                    keyboardType: TextInputType.number,
                    decoration: const InputDecoration(
                      labelText: 'Quantité totale *',
                    ),
                    validator: (v) {
                      final n = int.tryParse((v ?? '').trim());
                      final min = r.allocated > 0 ? r.allocated : 1;
                      return n != null && n >= min && n <= 1000000
                          ? null
                          : 'De $min à 1 000 000';
                    },
                  ),
                ),
              ],
            ),
            if (r.used)
              Text(
                'Article lié à une visite · Quantité engagée : ${r.allocated}. Suppression indisponible pour conserver l’historique ; la quantité totale reste modifiable.',
              ),
          ],
        ),
      ),
    );
  }
}
